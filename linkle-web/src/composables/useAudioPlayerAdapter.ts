import { reactive } from 'vue'
import { useAudioPlaybackStore } from '../domains/playback/audioPlaybackStore'
import { useRoomCommandStore } from '../domains/realtime/roomCommandStore'
import { useRoomRealtimeCoordinator } from '../domains/realtime/roomRealtimeCoordinator'
import { useRoomRuntimeStore } from '../domains/realtime/roomRuntimeStore'
import { useRoomStateSynchronizer } from '../domains/realtime/roomStateSynchronizer'
import { realtimeClient } from '../transport/realtimeClient'
import type { PlaybackEngineHost, PlaybackEventPayload, PlaybackEventType } from '../domains/playback/playbackEngine'

// Narrow adapter for the existing audio recovery engine. It contains no state;
// every property delegates to its authoritative domain store.
//
// This is the single place where an engine meets the room. Both the native
// audio engine and the YouTube iframe engine talk to this surface, so the two
// engines share one type boundary instead of each holding its own view of the
// playback state.
export function useAudioPlayerAdapter(): PlaybackEngineHost {
  const runtime = useRoomRuntimeStore()
  const audio = useAudioPlaybackStore()
  const commands = useRoomCommandStore()
  const coordinator = useRoomRealtimeCoordinator()
  const synchronizer = useRoomStateSynchronizer()

  return reactive({
    get nowPlaying() { return runtime.nowPlaying },
    get queue() { return runtime.queue },
    get isQueueSettled() { return runtime.playbackQueueVersion === runtime.lastQueueVersion },
    get isPaused() { return runtime.isPaused },
    get isBuffering() { return audio.isBuffering },
    set isBuffering(value: boolean) { audio.isBuffering = value },
    get bufferedMs() { return audio.bufferedMs },
    set bufferedMs(value: number) { audio.bufferedMs = value },
    get isErrorState() { return audio.isErrorState },
    set isErrorState(value: boolean) { audio.isErrorState = value },
    get isSeekingPreview() { return audio.isSeekingPreview },
    get forceNextSyncSeek() { return audio.forceNextSyncSeek },
    set forceNextSyncSeek(value: boolean) { audio.forceNextSyncSeek = value },
    setPlaybackPosition: audio.setPlaybackPosition,
    getCurrentProgress: synchronizer.getCurrentProgress,
    serverNow: () => Math.round(Date.now() + runtime.serverClockOffset),
    togglePause: commands.togglePause,
    playNext: commands.playNext,
    playPrevious: commands.playPrevious,
    tryReconnect: coordinator.tryReconnect,
    requestSyncRefresh: coordinator.requestSyncRefresh,
    reportPlayback: (type: PlaybackEventType, payload: PlaybackEventPayload) => {
      if (type === 'playback.error') return realtimeClient.send(type, { playEpoch: payload.playEpoch, queueId: payload.queueId, code: payload.code ?? 'retries-exhausted' })
      if (type === 'playback.started') return realtimeClient.send(type, { playEpoch: payload.playEpoch, queueId: payload.queueId, positionMs: payload.positionMs ?? 0, clientTime: payload.clientTime ?? Date.now(), durationMs: payload.durationMs ?? 0 })
      if (type === 'playback.stalled') return realtimeClient.send(type, { playEpoch: payload.playEpoch, queueId: payload.queueId, positionMs: payload.positionMs ?? 0 })
      return realtimeClient.send(type, { playEpoch: payload.playEpoch, queueId: payload.queueId })
    },
  }) as PlaybackEngineHost
}
