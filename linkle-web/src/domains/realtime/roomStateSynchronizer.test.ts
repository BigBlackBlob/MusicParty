import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { PlayerStateServerEnvelope } from '../../contracts/generated/websocket'
import { realtimeClient } from '../../transport/realtimeClient'
import { useRoomCommandBus } from './roomCommandBus'
import { useRoomRuntimeStore } from './roomRuntimeStore'
import { useRoomStateSynchronizer } from './roomStateSynchronizer'

vi.mock('../../transport/realtimeClient', () => ({ realtimeClient: { send: vi.fn(() => true) } }))

const state = (queueEpoch: string, queueVersion: number): PlayerStateServerEnvelope['payload'] => ({
  queueEpoch, queueVersion, stateVersion: 0, playEpoch: 0, serverTimestamp: 1000,
  queue: [{ queueId: queueEpoch, status: 'PENDING',
    music: { id: 'track', name: 'Track', artists: [], duration: 0, platform: 'local', coverUrl: '', url: '', needsProxy: false },
    enqueuedBy: { publicId: 'user', name: 'User', isGuest: false } }],
  isShuffle: false, isPaused: true, isPauseLocked: false, isSkipLocked: false,
  isShuffleLocked: false, isLoading: false, historyCursor: 0,
})

/**
 * A compact update: the same snapshot without the queue.
 *
 * The server omits `queue` on compact updates, so the field is dropped rather
 * than set to `undefined`.
 */
const compact = (
  payload: PlayerStateServerEnvelope['payload'],
  overrides: Partial<PlayerStateServerEnvelope['payload']> = {},
): PlayerStateServerEnvelope['payload'] => {
  const { queue: _queue, ...rest } = payload
  return { ...rest, ...overrides }
}

describe('runtime generation recovery', () => {
  beforeEach(() => { setActivePinia(createPinia()); vi.clearAllMocks() })

  it('replaces a high old version with a rebuilt snapshot and converges without resync', () => {
    const sync = useRoomStateSynchronizer()
    const runtime = useRoomRuntimeStore()
    const mutations = useRoomCommandBus()
    sync.syncState({ ...state('old', 90), stateVersion: 20 })
    mutations.beginMutation({ mutationId: 'old-drag', kind: 'reorder', timeoutMs: 1000, onTimeout: vi.fn() })
    sync.syncState(state('rebuilt', 1))
    expect(runtime.queueEpoch).toBe('rebuilt')
    expect(runtime.queue.map(item => item.queueId)).toEqual(['rebuilt'])
    expect(runtime.lastQueueVersion).toBe(1)
    expect(mutations.hasPendingMutations).toBe(false)
    sync.syncState({ ...state('old', 91), stateVersion: 21 })
    sync.syncState(state('rebuilt', 1))
    expect(runtime.queueEpoch).toBe('rebuilt')
    expect(runtime.queue.map(item => item.queueId)).toEqual(['rebuilt'])
    expect(realtimeClient.send).not.toHaveBeenCalled()
  })

  it('applies socket state while the document is hidden', () => {
    vi.useFakeTimers()
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    try {
      const sync = useRoomStateSynchronizer()
      const runtime = useRoomRuntimeStore()
      sync.scheduleSyncState(state('hidden', 1))
      expect(runtime.queue).toEqual([])

      vi.runAllTimers()
      expect(runtime.queue.map(item => item.queueId)).toEqual(['hidden'])
    } finally {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
      vi.useRealTimers()
    }
  })

  it('preserves the queue when applying compact playback updates', () => {
    const sync = useRoomStateSynchronizer()
    const runtime = useRoomRuntimeStore()
    sync.syncState(state('room', 1))
    const queue = runtime.queue
    sync.syncState(compact(state('room', 1), { stateVersion: 1, isPaused: false }))
    expect(runtime.queue).toBe(queue)
    expect(runtime.isPaused).toBe(false)
    expect(realtimeClient.send).not.toHaveBeenCalled()
  })

  it('requires a full baseline before accepting compact updates for a generation', () => {
    const sync = useRoomStateSynchronizer()
    const runtime = useRoomRuntimeStore()
    sync.syncState(compact(state('room', 1)))
    expect(runtime.queueEpoch).toBe('')
    expect(realtimeClient.send).toHaveBeenCalledWith('player.resync', {})
    sync.syncState(state('room', 1))
    vi.clearAllMocks()
    sync.syncState(compact(state('rebuilt', 1)))
    expect(runtime.queueEpoch).toBe('room')
    expect(realtimeClient.send).toHaveBeenCalledWith('player.resync', {})
  })

  it('retains an initial snapshot coalesced with a compact update', () => {
    vi.useFakeTimers()
    try {
      const sync = useRoomStateSynchronizer()
      const runtime = useRoomRuntimeStore()
      sync.scheduleSyncState(state('room', 1))
      sync.scheduleSyncState(compact(state('room', 1), { stateVersion: 1, isPaused: false }))
      vi.runAllTimers()
      expect(runtime.queue.map(item => item.queueId)).toEqual(['room'])
      expect(runtime.isPaused).toBe(false)
      expect(realtimeClient.send).not.toHaveBeenCalled()
    } finally { vi.useRealTimers() }
  })

  it('checks queue gaps after pending patch frames and requests resync only for missing patches', () => {
    vi.useFakeTimers()
    try {
      const sync = useRoomStateSynchronizer()
      const runtime = useRoomRuntimeStore()
      sync.syncState(state('room', 1))
      sync.scheduleSyncState(compact(state('room', 2), { stateVersion: 1 }))
      sync.scheduleQueuePatch({ operation: 'clear', queueEpoch: 'room', queueVersion: 2 })
      vi.runAllTimers()
      expect(runtime.queue).toEqual([])
      expect(runtime.lastQueueVersion).toBe(2)
      expect(realtimeClient.send).not.toHaveBeenCalled()
      sync.syncState(compact(state('room', 3), { stateVersion: 2 }))
      vi.runAllTimers()
      expect(realtimeClient.send).toHaveBeenCalledWith('player.resync', {})
    } finally { vi.useRealTimers() }
  })
})
