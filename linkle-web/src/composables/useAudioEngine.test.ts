import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref, type App, type Ref } from 'vue'
import { useAudioEngine, type NativeAudioEngine } from './useAudioEngine'
import type { PlaybackEngineHost, PlaybackEventPayload, PlaybackEventType } from '../domains/playback/playbackEngine'
import type { NowPlaying } from '../contracts/generated/models'

let app: App | undefined

afterEach(() => {
  app?.unmount()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** A stand-in for the media element that only implements what the engine reads. */
function fakeAudioElement() {
  return {
    pause: vi.fn(),
    load: vi.fn(),
    play: vi.fn().mockResolvedValue(undefined),
    error: { code: 4 },
    readyState: 0,
    networkState: 3,
    volume: 1,
    currentTime: 0,
    duration: 0,
    buffered: { length: 0, start: () => 0, end: () => 0 },
    seekable: { length: 0 },
  }
}

/** The track the fake room is playing. */
function fakeNowPlaying(): NowPlaying {
  return {
    music: {
      id: 'local-7',
      name: 'Local Track',
      url: '/api/local/media/local-7',
      artists: [],
      duration: 180000,
      platform: 'local',
      coverUrl: '',
      needsProxy: false,
    },
    currentPosition: 0,
    likedUserIds: [],
    likeMarkers: [],
    playEpoch: 7,
    positionUpdatedAt: 0,
    queueId: 'queue-7',
    sessionState: 'playing',
  }
}

function engine(userVolume?: Ref<number | undefined>, offsetDb?: Ref<number | undefined>) {
  const reportPlayback = vi.fn<(type: PlaybackEventType, payload: PlaybackEventPayload) => void>()
  const audio = fakeAudioElement()
  const player: PlaybackEngineHost = {
    nowPlaying: fakeNowPlaying(),
    queue: [],
    isQueueSettled: true,
    isPaused: false,
    isBuffering: false,
    isErrorState: false,
    isSeekingPreview: false,
    forceNextSyncSeek: false,
    bufferedMs: 0,
    reportPlayback,
    getCurrentProgress: () => 0,
    setPlaybackPosition: vi.fn(),
    serverNow: () => Date.now(),
    togglePause: vi.fn(),
    playNext: vi.fn(),
    playPrevious: vi.fn(),
    tryReconnect: vi.fn(),
    requestSyncRefresh: vi.fn(),
  }
  const audioRef = ref(audio as unknown as HTMLAudioElement | null)
  let controls: NativeAudioEngine | undefined
  app = createApp({
    setup() {
      controls = useAudioEngine({
        audioRef: audioRef as Ref<HTMLAudioElement | null>,
        player,
        userVolumeRef: userVolume ?? ref<number | undefined>(undefined),
        offsetDbRef: offsetDb ?? ref<number | undefined>(undefined),
      })
      return () => h('div')
    },
  })
  app.mount(document.createElement('div'))
  return { audio, audioRef, controls: controls as NativeAudioEngine, player, reportPlayback }
}

it('applies the current offset after an element switch and before replaying after a reload', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ status: 404 }))
  const offsetDb = ref<number | undefined>(-6)
  const { audio, audioRef, controls } = engine(ref<number | undefined>(0.8), offsetDb)
  expect(audio.volume).toBeCloseTo(0.40095, 5)

  const standby = { ...audio, volume: 1, load: vi.fn(), play: vi.fn().mockResolvedValue(undefined) }
  audioRef.value = standby as unknown as HTMLAudioElement
  await nextTick()
  expect(standby.volume).toBeCloseTo(0.40095, 5)
  offsetDb.value = -12
  await nextTick()
  expect(standby.volume).toBeCloseTo(0.20095, 5)

  controls.handleError()
  standby.load.mockImplementation(() => { standby.volume = 1 })
  await vi.advanceTimersByTimeAsync(1500)
  expect(standby.load).toHaveBeenCalledOnce()
  let volumeAtPlay: number | undefined
  standby.play.mockImplementation(() => {
    volumeAtPlay = standby.volume
    return Promise.resolve()
  })
  controls.checkAutoPlay()
  expect(standby.play).toHaveBeenCalledOnce()
  expect(volumeAtPlay).toBeCloseTo(0.20095, 5)
})

describe('terminal playback errors', () => {
  it('reports retry exhaustion once for the current epoch', () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ status: 404 }))
    const { controls, reportPlayback } = engine()
    for (let i = 0; i < 5; i++) controls.handleError()
    expect(reportPlayback).toHaveBeenCalledExactlyOnceWith('playback.error', { playEpoch: 7, queueId: 'queue-7', code: 'retries-exhausted' })
  })

  it('reports retry exhaustion after a stream claim and deduplicates each code per epoch', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ status: 422, json: async () => ({ code: 'stream-trial-only' }) }))
    const { controls, reportPlayback } = engine()
    controls.handleError()
    await vi.waitFor(() => expect(reportPlayback).toHaveBeenCalledTimes(1))
    controls.handleError()
    controls.handleError()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3))
    controls.handleError()
    controls.handleError()
    expect(reportPlayback.mock.calls).toEqual([
      ['playback.error', { playEpoch: 7, queueId: 'queue-7', code: 'stream-trial-only' }],
      ['playback.error', { playEpoch: 7, queueId: 'queue-7', code: 'retries-exhausted' }],
    ])
  })

  it.each(['stream-trial-only', 'stream-unavailable'])('reports a terminal 422 %s without waiting for retries', async code => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ status: 422, json: async () => ({ code }) }))
    const { controls, reportPlayback } = engine()
    controls.handleError()
    await vi.waitFor(() => expect(reportPlayback).toHaveBeenCalledExactlyOnceWith('playback.error', { playEpoch: 7, queueId: 'queue-7', code }))
  })
})
