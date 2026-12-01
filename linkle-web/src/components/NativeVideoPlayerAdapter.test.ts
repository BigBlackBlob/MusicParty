import { createApp, nextTick, type App } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import AudioEngine from './AudioEngine.vue'
import NativeVideoPlayerAdapter from './NativeVideoPlayerAdapter.vue'
import { useRoomRuntimeStore } from '../domains/realtime/roomRuntimeStore'
import { useAudioPlaybackStore } from '../domains/playback/audioPlaybackStore'
import { useVideoViewStore } from '../domains/playback/videoView'
import { useToastStore } from '../stores/toast'
import { useUiStore } from '../stores/ui'
import { realtimeClient } from '../transport/realtimeClient'

vi.mock('../domains/playback/lyrics', () => ({ useLyricsStore: () => ({ load: vi.fn() }) }))

let app: App | undefined
let host: HTMLDivElement

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  setActivePinia(createPinia())
  useUiStore().locale = 'zh'
  useRoomRuntimeStore().nowPlaying = {
    music: { id: 'clip-1', name: 'Clip', artists: [], coverUrl: '', url: '/api/local/media/clip-1', needsProxy: false, platform: 'local', duration: 30000, kind: 'media_file', playerType: 'native-video' },
    queueId: 'queue-1', playEpoch: 1, currentPosition: 0, positionUpdatedAt: 0, likedUserIds: [], likeMarkers: [], sessionState: 'ready',
  }
  vi.spyOn(realtimeClient, 'send').mockReturnValue(true)
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  host = document.createElement('div')
  document.body.append(host)
})

afterEach(() => {
  app?.unmount(); app = undefined
  host.remove()
  vi.restoreAllMocks(); vi.useRealTimers()
})

it('renders a native video element for a direct video link', async () => {
  app = createApp(AudioEngine)
  app.mount(host)
  await nextTick()

  const video = host.querySelector('video')!
  expect(video).not.toBeNull()
  expect(video.getAttribute('src')).toBe('/api/local/media/clip-1')
  expect(host.querySelector('audio')).toBeNull()
})

it('keeps the video mounted and hides its controls when the picture is collapsed', async () => {
  app = createApp(AudioEngine)
  app.mount(host)
  await nextTick()

  const video = host.querySelector('video')!
  const frame = video.closest('[data-video-mode]')!
  expect(video.controls).toBe(false)
  useVideoViewStore().collapsed = true
  await nextTick()
  expect(frame.getAttribute('data-video-mode')).toBe('hidden')
  expect(frame.hasAttribute('inert')).toBe(true)
  expect(host.querySelector('video')).toBe(video)
})

it('reports a failed video stream once', async () => {
  app = createApp(NativeVideoPlayerAdapter)
  app.mount(host)
  await nextTick()

  const video = host.querySelector('video')!
  video.dispatchEvent(new Event('error'))
  await nextTick()

  expect(useAudioPlaybackStore().isErrorState).toBe(true)
  expect(useToastStore().toasts).toHaveLength(1)
  expect(realtimeClient.send).toHaveBeenCalledExactlyOnceWith('playback.error', { playEpoch: 1, queueId: 'queue-1', code: 'stream-unavailable' })
})

it('keeps the native video engine away from the audio engines', async () => {
  const runtime = useRoomRuntimeStore()
  const now = runtime.nowPlaying!
  runtime.nowPlaying = { ...now, music: { ...now.music, playerType: 'audio' } }

  app = createApp(AudioEngine)
  app.mount(host)
  await nextTick()

  expect(host.querySelector('video')).toBeNull()
  expect(host.querySelector('audio')).not.toBeNull()
})

it('plays the picture next to the sound for a split track', async () => {
  const runtime = useRoomRuntimeStore()
  const now = runtime.nowPlaying!
  runtime.nowPlaying = {
    ...now,
    music: {
      ...now.music,
      id: 'BV1abC23dEF4',
      platform: 'bilibili',
      playerType: 'native-video',
      url: '/api/bilibili/stream/BV1abC23dEF4',
      videoUrl: '/api/bilibili/video/BV1abC23dEF4',
    },
  }

  app = createApp(AudioEngine)
  app.mount(host)
  await nextTick()

  // The Bilibili video track carries no sound, so the audio engine has to
  // stay mounted next to the video element.
  const video = host.querySelector('video')!
  expect(video.getAttribute('src')).toBe('/api/bilibili/video/BV1abC23dEF4')
  const audio = host.querySelector('audio')!
  expect(audio.getAttribute('src')).toBe('/api/bilibili/stream/BV1abC23dEF4')
})

it('keeps the picture silent for a split track', async () => {
  const runtime = useRoomRuntimeStore()
  const now = runtime.nowPlaying!
  runtime.nowPlaying = {
    ...now,
    music: {
      ...now.music,
      platform: 'bilibili',
      playerType: 'native-video',
      videoUrl: '/api/bilibili/video/BV1abC23dEF4',
    },
  }

  app = createApp(AudioEngine)
  app.mount(host)
  await nextTick()

  const video = host.querySelector('video') as HTMLVideoElement
  expect(video.muted).toBe(true)
  expect(video.volume).toBe(0)
})
