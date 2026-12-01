import { storeToRefs } from 'pinia'
import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { Music, NowPlaying, QueueItem } from '../../contracts/generated/models'
import type { ClientEnvelope, ControlAckServerEnvelope, QueuePatchServerEnvelope } from '../../contracts/generated/websocket'
import { applyQueueReorder, type QueueReorderPosition } from '../../utils/queueReorder'
import { realtimeClient } from '../../transport/realtimeClient'
import { useToastStore } from '../../stores/toast'
import { useUserStore } from '../../stores/user'
import { useLikedSongsStore } from '../playback/likedSongs'
import { useStreamPreferenceStore } from '../playback/streamPreference'
import { useRealtimeConnectionStore } from './realtimeConnectionStore'
import { useRoomCommandBus, type QueueMutationKind } from './roomCommandBus'
import { useRoomRuntimeStore } from './roomRuntimeStore'

type ClientType = ClientEnvelope['type']
type ClientPayload<T extends ClientType> = Extract<ClientEnvelope, { type: T }>['payload']
type QueuePatch = QueuePatchServerEnvelope['payload']
type DeferredQueueUpdate = { queue: QueueItem[]; version: number; snapshot: boolean; epoch: string }
type EnqueueEnvelope = Extract<ClientEnvelope, { type: 'enqueue' | 'enqueue.album' | 'enqueue.playlist' | 'enqueue.room-playlist' }>
type QueueMutationEnvelope = Extract<ClientEnvelope, { type: 'queue.top' | 'queue.remove' | 'queue.batch-top' | 'queue.batch-remove' }>

const localCooldownMs = 500

export const useRoomCommandStore = defineStore('room-commands', () => {
  const runtime = useRoomRuntimeStore()
  const connection = useRealtimeConnectionStore()
  const mutationBus = useRoomCommandBus()
  const user = useUserStore()
  const likedSongs = useLikedSongsStore()
  const streamPreference = useStreamPreferenceStore()
  const { queue } = storeToRefs(runtime)
  const { connected, canOperate, lastResyncSentAt } = storeToRefs(connection)
  const lastControlTime = ref(0)
  let lastAuthPromptAt = 0
  let deferredQueueUpdate: DeferredQueueUpdate | null = null
  let likeToggleInProgress = false
  const pendingLikes = new Map<string, { music: Music; result: 'liked' | 'unliked'; actorId: string; previousLiked: boolean; settlePersonal?: ((accepted: boolean) => void); acked: boolean }>()
  const pendingPause = new Map<string, boolean>()
  const pendingControls = new Map<string, { kind: 'next' | 'previous' | 'seek'; previousPosition: number; previousLoading: boolean }>()
  const retryableCommands = new Map<string, { envelope: ClientEnvelope; scopeId: string; actorId: string; socketGeneration: number; expiresAt: number; kind: 'pause' | 'next' | 'previous' | 'seek' | 'like' | 'unlike' | 'reorder' }>()

  function notifyFailure(message: string, type: 'warning' | 'error' = 'warning'): void {
    useToastStore().add({ title: '操作未生效', message, type, duration: 2200 })
  }

  // Spreading the resolved intent keeps the field absent when the platform has
  // no video rendition, so the server keeps its legacy behaviour.
  function streamIntent(platform?: string): { preferredStream?: string } {
    const resolved = platform === undefined
      ? streamPreference.preferredStream
      : streamPreference.resolvePreferredStream(platform)
    return resolved ? { preferredStream: resolved } : {}
  }

  function requireAuth(): boolean {
    if (user.hasDisplayName) return true
    user.showNameModal = true
    const now = Date.now()
    if (now - lastAuthPromptAt > 1200) {
      lastAuthPromptAt = now
      notifyFailure('请先设置昵称再控制播放')
    }
    return false
  }

  // Offline or unsynced commands are refused, never queued for later.
  function requireLive(message: string): boolean {
    if (canOperate.value && realtimeClient.connected) return true
    notifyFailure(message, 'error')
    return false
  }

  function requestResync(reason = 'manual', force = false): boolean {
    const now = Date.now()
    if (!force && now - lastResyncSentAt.value < 500) return false
    lastResyncSentAt.value = now
    return realtimeClient.send('player.resync', {})
  }

  function setQueue(nextQueue: QueueItem[], queueVersion: number, options: { snapshot?: boolean; epoch?: string } = {}): boolean {
    if (!Number.isFinite(queueVersion)) {
      requestResync('queue-version-missing', true)
      return false
    }
    const update = { queue: nextQueue, version: queueVersion, snapshot: options.snapshot ?? false, epoch: options.epoch ?? runtime.queueEpoch }
    if (mutationBus.hasMutationKind('reorder')) {
      deferredQueueUpdate = update
      return false
    }
    const result = runtime.replaceQueue(update.queue, update.version, update.snapshot)
    if (result === 'version-gap' || result === 'invalid') requestResync('queue-version-gap', true)
    return result === 'applied'
  }

  function resetQueueGeneration(): void {
    deferredQueueUpdate = null
    mutationBus.reset()
    for (const pending of pendingLikes.values()) {
      // Only roll back un-acked likes — acked ones are waiting for the server
      // snapshot to confirm, and mergeOptimisticLikes will clean them up.
      if (!pending.acked) rollbackLike(pending.music, pending.actorId, pending.previousLiked, pending.settlePersonal)
    }
    pendingLikes.clear()
    pendingControls.clear()
    retryableCommands.clear()
  }

  function sendRetryableCommand(
    mutationId: string,
    kind: 'pause' | 'next' | 'previous' | 'seek' | 'like' | 'unlike' | 'reorder',
    envelope: ClientEnvelope,
    timeoutMs: number,
    onTimeout: () => void,
  ): boolean {
    const scopeId = runtime.idempotencyScopeId
    if (!scopeId || !realtimeClient.sendEnvelope(envelope)) return false
    const ttlMs = runtime.idempotencyTtlMs > 0 ? Math.min(timeoutMs, runtime.idempotencyTtlMs) : timeoutMs
    const retryWindowMs = Math.max(0, ttlMs - 1000)
    retryableCommands.set(mutationId, {
      envelope, scopeId, actorId: user.publicId, socketGeneration: realtimeClient.generation,
      expiresAt: Date.now() + retryWindowMs, kind,
    })
    mutationBus.beginMutation({
      mutationId, kind, timeoutMs: retryWindowMs,
      onTimeout: () => {
        retryableCommands.delete(mutationId)
        onTimeout()
      },
    })
    return true
  }

  function retryPendingCommands(scopeId: string): void {
    if (!scopeId || !connected.value || !realtimeClient.connected) return
    for (const [mutationId, pending] of retryableCommands) {
      if (pending.scopeId !== scopeId || pending.actorId !== user.publicId) {
        mutationBus.settleMutation(mutationId)
        retryableCommands.delete(mutationId)
        pendingLikes.get(mutationId)?.settlePersonal?.(false)
        pendingLikes.delete(mutationId)
        continue
      }
      if (pending.socketGeneration === realtimeClient.generation || Date.now() >= pending.expiresAt) continue
      if (realtimeClient.sendEnvelope(pending.envelope)) pending.socketGeneration = realtimeClient.generation
    }
  }

  function settleControl(ack: ControlAckServerEnvelope['payload']): void {
    if (!ack.mutationId) return
    const pending = retryableCommands.get(ack.mutationId)
    if (!pending) return
    retryableCommands.delete(ack.mutationId)
    mutationBus.settleMutation(ack.mutationId)
    if (pending.kind === 'pause') {
      const previousPaused = pendingPause.get(ack.mutationId)
      pendingPause.delete(ack.mutationId)
      if (ack.outcome !== 'applied') {
        if (previousPaused !== undefined) runtime.isPaused = previousPaused
        notifyFailure(ack.code || '播放控制未生效，请重试', 'error')
        requestResync('pause-rejected', true)
      }
      return
    }
    const optimistic = pendingControls.get(ack.mutationId)
    pendingControls.delete(ack.mutationId)
    if (optimistic && ack.outcome !== 'applied') {
      runtime.isLoading = optimistic.previousLoading
      if (pending.kind === 'seek') {
        runtime.remotePosition = optimistic.previousPosition
        if (runtime.nowPlaying) runtime.nowPlaying.currentPosition = optimistic.previousPosition
      }
      notifyFailure(ack.code || '播放控制未生效，请重试', 'error')
      requestResync(`${pending.kind}-rejected`, true)
    }
  }

  function applyQueuePatch(patch: QueuePatch): boolean {
    if (!Number.isFinite(patch.queueVersion)) {
      requestResync('queue-patch-invalid', true)
      return false
    }
    if (mutationBus.hasMutationKind('reorder')) {
      if (patch.operation !== 'snapshot') {
        requestResync('queue-patch-during-mutation', true)
        return false
      }
      deferredQueueUpdate = { queue: patch.queue ?? [], version: patch.queueVersion, snapshot: true, epoch: patch.queueEpoch ?? runtime.queueEpoch }
      return false
    }
    const result = runtime.applyQueuePatch(patch)
    if (result === 'version-gap' || result === 'invalid') requestResync('queue-version-gap', true)
    return result === 'applied'
  }

  function applyDeferredQueueUpdate(): void {
    if (!deferredQueueUpdate) return
    if (deferredQueueUpdate.epoch === runtime.queueEpoch) runtime.replaceQueue(deferredQueueUpdate.queue, deferredQueueUpdate.version, deferredQueueUpdate.snapshot)
    deferredQueueUpdate = null
  }

  function settleQueueReorder(mutationId: string, accepted: boolean, reason = ''): void {
    if (!mutationBus.settleMutation(mutationId)) return
    retryableCommands.delete(mutationId)
    if (!accepted) {
      deferredQueueUpdate = null
      notifyFailure(reason === 'RATE_LIMITED' ? '队列操作太快了，请稍后重试' : '队列已更新，请重试排序')
      requestResync('queue-reorder-nack', true)
      return
    }
    if (!mutationBus.hasMutationKind('reorder')) applyDeferredQueueUpdate()
  }

  function settleQueueMutation(mutationId: string, accepted: boolean, reason = ''): void {
    if (!mutationBus.settleMutation(mutationId) || accepted) return
    notifyFailure(reason === 'RATE_LIMITED' ? '队列操作太快了，请稍后重试' : '队列操作未生效，请重试')
    requestResync('queue-mutation-nack', true)
  }

  function settleEnqueue(mutationId: string, accepted: boolean, reason = ''): void {
    if (!mutationBus.settleMutation(mutationId) || accepted) return
    notifyFailure(reason || '点歌失败，请重试', 'error')
    requestResync('enqueue-nack', true)
  }

  function checkCooldown(): boolean {
    const now = Date.now()
    if (now - lastControlTime.value < localCooldownMs) {
      notifyFailure('操作太快了，稍等一下再试')
      return false
    }
    lastControlTime.value = now
    return true
  }

  function sendControl<T extends 'control.next' | 'control.previous' | 'control.toggle-pause' | 'control.toggle-shuffle' | 'control.seek'>(
    destination: T,
    payload: ClientPayload<T>,
    cooldown = true,
  ): boolean {
    if (!requireAuth()) return false
    if (!requireLive('播放服务尚未连接或同步，请稍后重试')) return false
    if (cooldown && !checkCooldown()) return false
    if (destination === 'control.toggle-pause' || destination === 'control.toggle-shuffle') {
      if (realtimeClient.sendEnvelope({ type: destination, payload } as ClientEnvelope)) return true
    } else {
      const kind = destination === 'control.next' ? 'next' : destination === 'control.previous' ? 'previous' : 'seek'
      const mutationId = mutationBus.createMutationId(kind)
      const previousPosition = runtime.nowPlaying?.currentPosition ?? 0
      const previousLoading = runtime.isLoading
      const envelope = {
        type: destination,
        payload: { ...payload, mutationId, idempotencyScopeId: runtime.idempotencyScopeId },
      } as ClientEnvelope
      const sent = sendRetryableCommand(mutationId, kind, envelope, 60_000, () => {
        const optimistic = pendingControls.get(mutationId)
        pendingControls.delete(mutationId)
        if (optimistic) {
          runtime.isLoading = optimistic.previousLoading
          if (kind === 'seek') {
            runtime.remotePosition = optimistic.previousPosition
            if (runtime.nowPlaying) runtime.nowPlaying.currentPosition = optimistic.previousPosition
          }
        }
        notifyFailure('播放控制确认超时，正在同步状态', 'error')
        requestResync(`${kind}-timeout`, true)
      })
      if (!sent) return false
      pendingControls.set(mutationId, { kind, previousPosition, previousLoading })
      if (kind === 'seek') {
        const positionMs = Number((payload as { positionMs?: number }).positionMs ?? 0)
        runtime.remotePosition = positionMs
        runtime.lastSyncTime = Date.now() + runtime.serverClockOffset
        if (runtime.nowPlaying) runtime.nowPlaying.currentPosition = positionMs
      } else {
        runtime.isLoading = true
      }
      return true
    }
    notifyFailure('指令没有发出，请等待连接恢复后再试', 'error')
    requestResync('control-send-failed', true)
    return false
  }

  const playbackContext = () => ({ playEpoch: runtime.nowPlaying?.playEpoch ?? runtime.lastPlayEpoch, queueId: runtime.nowPlaying?.queueId ?? '', stateVersion: runtime.lastStateVersion, positionMs: Math.round(runtime.nowPlaying?.currentPosition ?? 0), clientTime: Date.now() })
  const playNext = (): boolean => sendControl('control.next', playbackContext())
  const playPrevious = (): boolean => sendControl('control.previous', playbackContext())
  function togglePause(): boolean {
    if (mutationBus.hasMutationKind('pause')) return false
    if (!requireAuth()) return false
    if (!connected.value || !realtimeClient.connected) {
      notifyFailure('播放服务尚未连接，请稍后重试', 'error')
      return false
    }
    if (!runtime.idempotencyScopeId) {
      notifyFailure('播放服务尚未同步，请稍后重试', 'error')
      return false
    }
    if (!checkCooldown()) return false
    const mutationId = mutationBus.createMutationId('pause')
    const previousPaused = runtime.isPaused
    runtime.isPaused = !previousPaused
    const envelope: ClientEnvelope = {
      type: 'control.toggle-pause',
      payload: { ...playbackContext(), mutationId, idempotencyScopeId: runtime.idempotencyScopeId },
    }
    if (sendRetryableCommand(mutationId, 'pause', envelope, 60_000, () => {
      pendingPause.delete(mutationId)
      runtime.isPaused = previousPaused
      notifyFailure('播放控制确认超时，正在同步状态', 'error')
      requestResync('pause-timeout', true)
    })) { pendingPause.set(mutationId, previousPaused); return true }
    runtime.isPaused = previousPaused
    notifyFailure('播放控制没有发出，请等待连接恢复后再试', 'error')
    return false
  }
  const toggleShuffle = (): boolean => sendControl('control.toggle-shuffle', {})
  const seek = (positionMs: number): boolean => sendControl('control.seek', { ...playbackContext(), positionMs }, false)

  async function toggleLike(music: Music | null | undefined): Promise<void> {
    if (!music || !requireAuth()) return
    if (likeToggleInProgress || mutationBus.hasMutationKind('like') || mutationBus.hasMutationKind('unlike')) return
    if (!connected.value || !realtimeClient.connected || !runtime.idempotencyScopeId) {
      notifyFailure('播放服务尚未连接，请稍后重试', 'error')
      return
    }
    const scopeId = runtime.idempotencyScopeId
    const actorId = user.publicId
    likeToggleInProgress = true
    try {
      const previousLiked = runtime.nowPlaying?.music.id === music.id
        && runtime.nowPlaying.music.platform === music.platform
        && runtime.nowPlaying.likedUserIds.includes(actorId)
      const result = previousLiked ? 'unliked' : 'liked'
      const epoch = runtime.nowPlaying?.playEpoch ?? runtime.lastPlayEpoch
      if (!runtime.nowPlaying || epoch <= 0 || runtime.nowPlaying.music.id !== music.id || runtime.nowPlaying.music.platform !== music.platform) {
        notifyFailure('当前曲目尚未同步，请稍后重试', 'error')
        return
      }
      const settlePersonal = user.isGuest ? undefined : likedSongs.stageLike(music, result === 'liked')
      if (result === 'liked') {
        runtime.nowPlaying.likedUserIds = [...new Set([...runtime.nowPlaying.likedUserIds, actorId])]
      } else {
        runtime.nowPlaying.likedUserIds = runtime.nowPlaying.likedUserIds.filter(id => id !== actorId)
      }
      const mutationId = mutationBus.createMutationId(result === 'liked' ? 'like' : 'unlike')
      const envelope: ClientEnvelope = {
        type: result === 'liked' ? 'control.like' : 'control.unlike',
        payload: { mutationId, idempotencyScopeId: scopeId, expectedPlayEpoch: epoch }
      }
      const sent = sendRetryableCommand(mutationId, result === 'liked' ? 'like' : 'unlike', envelope, 60_000, () => {
        const pending = pendingLikes.get(mutationId)
        pendingLikes.delete(mutationId)
        if (!pending) return
        rollbackLike(pending.music, pending.actorId, pending.previousLiked, pending.settlePersonal)
        notifyFailure('红心确认超时，请稍后重试', 'error')
        requestResync('like-timeout', true)
      })
      if (!sent) {
        rollbackLike(music, actorId, previousLiked, settlePersonal)
        notifyFailure('红心操作未发送，请稍后重试', 'error')
        return
      }
      pendingLikes.set(mutationId, { music, result, actorId, previousLiked, ...(settlePersonal ? { settlePersonal } : {}), acked: false })
    } finally {
      likeToggleInProgress = false
    }
  }

  function rollbackLike(music: Music, actorId: string, previousRoomLiked: boolean, settlePersonal: ((accepted: boolean) => void) | undefined): void {
    if (user.publicId !== actorId) return
    settlePersonal?.(false)
    if (runtime.nowPlaying?.music.id === music.id && runtime.nowPlaying.music.platform === music.platform) {
      runtime.nowPlaying.likedUserIds = previousRoomLiked
        ? [...new Set([...runtime.nowPlaying.likedUserIds, actorId])]
        : runtime.nowPlaying.likedUserIds.filter(id => id !== actorId)
    }
  }

  // Called by the state synchronizer before applying an incoming nowPlaying snapshot.
  // If a like/unlike for the current track is still pending, the server snapshot may
  // not yet reflect it — preserve the optimistic likedUserIds so the heart doesn't flicker.
  function mergeOptimisticLikes(incoming: NowPlaying | null): NowPlaying | null {
    if (!incoming) return incoming
    for (const [mutationId, pending] of pendingLikes.entries()) {
      if (pending.music.id !== incoming.music.id || pending.music.platform !== incoming.music.platform) continue
      const actorId = pending.actorId
      const serverAlreadyApplied = pending.result === 'liked'
        ? incoming.likedUserIds.includes(actorId)
        : !incoming.likedUserIds.includes(actorId)
      if (serverAlreadyApplied) {
        pending.settlePersonal?.(true)
        // Server snapshot now reflects our like — safe to discard the pending entry.
        pendingLikes.delete(mutationId)
        continue
      }
      // Server hasn't caught up yet — keep the optimistic state applied.
      const merged = pending.result === 'liked'
        ? [...new Set([...incoming.likedUserIds, actorId])]
        : incoming.likedUserIds.filter((id: string) => id !== actorId)
      return { ...incoming, likedUserIds: merged }
    }
    return incoming
  }

  function settleLike(ack: ControlAckServerEnvelope['payload']): void {
    if (!ack.mutationId) return
    const pending = pendingLikes.get(ack.mutationId)
    if (!pending) return
    // On accepted: keep entry in pendingLikes so mergeOptimisticLikes continues
    // applying the optimistic state until the server snapshot confirms the change.
    // mergeOptimisticLikes will remove it once serverAlreadyApplied becomes true.
    retryableCommands.delete(ack.mutationId)
    mutationBus.settleMutation(ack.mutationId)
    if (ack.outcome === 'rejected') {
      pendingLikes.delete(ack.mutationId)
      rollbackLike(pending.music, pending.actorId, pending.previousLiked, pending.settlePersonal)
      notifyFailure(ack.code || '红心操作未生效，请重试', 'error')
    } else {
      pending.settlePersonal?.(true)
      pending.acked = true
    }
  }

  function sendEnqueue(
    kind: Extract<QueueMutationKind, 'enqueue' | 'enqueue-album' | 'enqueue-playlist' | 'enqueue-room-playlist'>,
    buildEnvelope: (mutationId: string) => EnqueueEnvelope,
  ): boolean {
    if (!requireAuth()) return false
    if (!connected.value) {
      notifyFailure('连接已断开，请等待连接恢复后再点歌', 'error')
      return false
    }
    const mutationId = mutationBus.createMutationId(kind)
    if (!realtimeClient.sendEnvelope(buildEnvelope(mutationId))) {
      notifyFailure('点歌指令未发送，请等待连接恢复后再试', 'error')
      return false
    }
    mutationBus.beginMutation({
      mutationId, kind, timeoutMs: 3000,
      onTimeout: () => {
        notifyFailure('点歌确认超时，正在同步队列', 'error')
        requestResync('enqueue-timeout', true)
      },
    })
    return true
  }

  // The stream intent travels with the enqueue so the runtime can pick the
  // playback engine. It is omitted for platforms without a video rendition.
  const enqueue = (platform: string, musicId: string): boolean => sendEnqueue('enqueue', mutationId => ({
    type: 'enqueue',
    payload: { platform, musicId, mutationId, ...streamIntent(platform) },
  }))
  const enqueuePlaylist = (platform: string, playlistId: string): boolean => sendEnqueue('enqueue-playlist', mutationId => ({
    type: 'enqueue.playlist',
    payload: { platform, playlistId, mutationId, ...streamIntent(platform) },
  }))
  const enqueueAlbum = (platform: string, albumId: string): boolean => sendEnqueue('enqueue-album', mutationId => ({
    type: 'enqueue.album',
    payload: { platform, albumId, mutationId, ...streamIntent(platform) },
  }))
  const enqueueRoomPlaylist = (playlistId: string): boolean => sendEnqueue('enqueue-room-playlist', mutationId => ({
    type: 'enqueue.room-playlist',
    // The room resolves the preference per track in a mixed-platform playlist.
    payload: { playlistId, mutationId, ...streamIntent() },
  }))

  function sendQueueMutation(
    kind: Extract<QueueMutationKind, 'top' | 'remove' | 'batch-top' | 'batch-remove'>,
    buildEnvelope: (mutationId: string) => QueueMutationEnvelope,
  ): boolean {
    if (!requireLive('连接已断开或尚未同步，队列操作未发送')) return false
    const mutationId = mutationBus.createMutationId(kind)
    if (!realtimeClient.sendEnvelope(buildEnvelope(mutationId))) {
      notifyFailure('队列操作没有发出，请等待连接恢复后再试', 'error')
      requestResync('queue-mutation-send-failed', true)
      return false
    }
    mutationBus.beginMutation({ mutationId, kind, timeoutMs: 1500, onTimeout: () => requestResync('queue-mutation-timeout', true) })
    return true
  }

  const topSong = (queueId: string): boolean => requireAuth() && sendQueueMutation('top', mutationId => ({ type: 'queue.top', payload: { queueId, mutationId } }))
  const removeSong = (queueId: string): boolean => requireAuth() && sendQueueMutation('remove', mutationId => ({ type: 'queue.remove', payload: { queueId, mutationId } }))
  const topSongs = (queueIds: string[]): boolean => queueIds.length > 0 && requireAuth() && sendQueueMutation('batch-top', mutationId => ({ type: 'queue.batch-top', payload: { queueIds, mutationId } }))
  const removeSongs = (queueIds: string[]): boolean => queueIds.length > 0 && requireAuth() && sendQueueMutation('batch-remove', mutationId => ({ type: 'queue.batch-remove', payload: { queueIds, mutationId } }))

  function reorderQueue(oldIndex: number, newIndex: number, queueId?: string | null, targetQueueId?: string | null, position: QueueReorderPosition = 'before'): boolean {
    if (!requireAuth()) return false
    if (!requireLive('连接已断开或尚未同步，排序未发送')) return false
    const mutationId = mutationBus.createMutationId('reorder')
    const payload = {
      oldIndex, newIndex, position, mutationId,
      ...(queueId ? { queueId } : {}),
      ...(targetQueueId ? { targetQueueId } : {}),
    }
    const envelope: ClientEnvelope = {
      type: 'queue.reorder',
      payload: { ...payload, mutationId },
    }
    if (!sendRetryableCommand(mutationId, 'reorder', envelope, 60_000, () => {
      applyDeferredQueueUpdate()
      requestResync('queue-reorder-timeout', true)
    })) {
      notifyFailure('队列排序没有发出，请等待连接恢复后再试', 'error')
      requestResync('queue-reorder-send-failed', true)
      return false
    }
    queue.value = applyQueueReorder(queue.value, { ...payload, queueId: queueId ?? null, targetQueueId: targetQueueId ?? null })
    return true
  }

  function reset(): void {
    resetQueueGeneration()
    lastControlTime.value = 0
  }

  return {
    requireAuth, canOperate,
    resetQueueGeneration, retryPendingCommands, setQueue, applyQueuePatch, settleQueueReorder, settleQueueMutation, settleEnqueue,
    settleControl,
    requestResync, playNext, playPrevious, togglePause, toggleShuffle, seek, toggleLike, settleLike, mergeOptimisticLikes,
    enqueue, enqueuePlaylist, enqueueAlbum, enqueueRoomPlaylist, topSong, removeSong, topSongs, removeSongs, reorderQueue,
    reset,
  }
})
