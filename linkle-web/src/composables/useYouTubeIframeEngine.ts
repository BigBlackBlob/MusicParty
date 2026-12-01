import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useAudioPlayerAdapter } from './useAudioPlayerAdapter'
import { useUiStore } from '../stores/ui'
import { useToastStore } from '../stores/toast'
import { getWidgetVolume } from '../utils/playbackVolume'
import type { PlaybackEngineHost, PlaybackErrorCode } from '../domains/playback/playbackEngine'
import type { PictureStatus } from '../domains/playback/videoView'

export interface YouTubePlayerInstance {
  loadVideoById: (video: { videoId: string; startSeconds: number }) => void
  cueVideoById: (video: { videoId: string; startSeconds: number }) => void
  playVideo: () => void
  pauseVideo: () => void
  destroy: () => void
  getCurrentTime: () => number
  getDuration: () => number
  seekTo: (seconds: number, allowSeekAhead: boolean) => void
  setVolume: (volume: number) => void
}

export interface YouTubePlayerEvents {
  onReady: () => void
  onStateChange: (event: { data: number }) => void
  onError: (event: { data: number }) => void
}

interface YouTubeApi {
  PlayerState: { PLAYING: number; BUFFERING: number; PAUSED: number; ENDED: number }
  Player: new (elementId: string, options: {
    width: string
    height: string
    videoId?: string | undefined
    playerVars: Record<string, unknown>
    events: YouTubePlayerEvents
  }) => YouTubePlayerInstance
}

type YouTubeHost = Window & typeof globalThis & {
  YT?: YouTubeApi
  onYouTubeIframeAPIReady?: (() => void) | undefined
}

export interface YouTubeIframeEngineOptions {
  /** DOM id of the element the YouTube IFrame API replaces with the player. */
  containerId: string
  /** Player width in CSS pixels. The hidden audio channel uses 1x1. */
  width?: string
  /** Player height in CSS pixels. The hidden audio channel uses 1x1. */
  height?: string
  /** Whether the embedded player shows its own controls. */
  controls?: number
}

let youtubeApiPromise: Promise<YouTubeApi> | undefined

function loadYouTubeAPI(): Promise<YouTubeApi> {
  const host = window as YouTubeHost
  if (host.YT?.Player) return Promise.resolve(host.YT)
  if (youtubeApiPromise) return youtubeApiPromise

  youtubeApiPromise = new Promise<YouTubeApi>((resolve, reject) => {
    const previousCallback = host.onYouTubeIframeAPIReady
    let script = document.querySelector<HTMLScriptElement>('script[src="https://www.youtube.com/iframe_api"]')
    const owned = !script
    const cleanup = () => {
      clearTimeout(timeout)
      script?.removeEventListener('error', fail)
      host.onYouTubeIframeAPIReady = previousCallback
    }
    const fail = () => {
      cleanup()
      if (owned) script?.remove()
      youtubeApiPromise = undefined
      reject(new Error('YouTube API unavailable'))
    }
    const timeout = setTimeout(fail, 15000)
    host.onYouTubeIframeAPIReady = () => {
      cleanup()
      previousCallback?.()
      if (!host.YT) {
        fail()
        return
      }
      resolve(host.YT)
    }
    if (!script) {
      script = document.createElement('script')
      script.src = 'https://www.youtube.com/iframe_api'
      script.async = true
    }
    script.addEventListener('error', fail, { once: true })
    if (owned) document.head.appendChild(script)
  })
  return youtubeApiPromise
}

/**
 * Drives a YouTube IFrame API player for the room playback state.
 *
 * Both the hidden audio channel (`youtube-embed`) and the visible video panel
 * (`video-embed`) run on this engine: the difference is only the size of the
 * container and whether the picture is shown.
 */
export function useYouTubeIframeEngine(options: YouTubeIframeEngineOptions) {
  const player: PlaybackEngineHost = useAudioPlayerAdapter()
  const ui = useUiStore()
  const toast = useToastStore()
  const effectiveVolume = computed(() => getWidgetVolume(ui.volume, ui.getPlatformVolumeOffset(player.nowPlaying?.music?.platform)))
  const needsUserGesture = ref(false)
  const pictureStatus = ref<PictureStatus>('loading')

  let ytPlayer: YouTubePlayerInstance | undefined
  let ready = false
  let destroyed = false
  let syncInterval: ReturnType<typeof setInterval> | undefined
  let bufferingTimeout: ReturnType<typeof setTimeout> | undefined
  let autoplayTimeout: ReturnType<typeof setTimeout> | undefined
  let autoplayPending = false
  let bufferingReported = false
  let currentVideoId = ''
  let failed = false

  function clearPlaybackTimers() {
    if (syncInterval) clearInterval(syncInterval)
    if (bufferingTimeout) clearTimeout(bufferingTimeout)
    if (autoplayTimeout) clearTimeout(autoplayTimeout)
    syncInterval = undefined
    bufferingTimeout = undefined
    autoplayTimeout = undefined
  }

  function seekToRoomPosition() {
    if (!ytPlayer || !currentVideoId) return
    const positionMs = player.getCurrentProgress()
    ytPlayer.seekTo(Math.max(0, positionMs) / 1000, true)
    player.forceNextSyncSeek = false
  }

  function loadCurrentVideo(embedId: string | undefined) {
    if (!embedId || !ready || !ytPlayer) return
    clearPlaybackTimers()
    failed = false
    player.isErrorState = false
    player.isBuffering = false
    currentVideoId = embedId
    pictureStatus.value = player.isPaused ? 'playing' : 'loading'
    needsUserGesture.value = false
    autoplayPending = !player.isPaused
    const video = { videoId: embedId, startSeconds: Math.max(0, player.getCurrentProgress()) / 1000 }
    if (player.isPaused) {
      ytPlayer.cueVideoById(video)
    } else {
      ytPlayer.loadVideoById(video)
    }
  }

  function reportError(code?: number) {
    if (destroyed || failed) return
    failed = true
    pictureStatus.value = 'failed'
    clearPlaybackTimers()
    autoplayPending = false
    needsUserGesture.value = code === 5
    player.isBuffering = false
    player.isErrorState = true
    const zh = ui.locale === 'zh'
    const hostname = window.location.hostname
    const ipOrigin = /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.startsWith('[')
    const embedMessage = ipOrigin
      ? (zh ? 'YouTube 拒绝嵌入播放，当前通过 IP 地址访问，请改用域名打开页面。' : 'YouTube refused embedded playback from this IP address. Open this page using a domain name.')
      : (zh ? 'YouTube 拒绝嵌入播放，可在 YouTube 原站打开。' : 'YouTube refused embedded playback. Open the video on YouTube.')
    const messages: Record<number, string> = {
      2: zh ? 'YouTube 视频链接或 ID 无效。' : 'The YouTube video link or ID is invalid.',
      5: zh ? 'YouTube 播放器加载失败，请点击启用声音重试。' : 'YouTube playback failed. Tap to enable sound to retry.',
      100: zh ? 'YouTube 视频不存在、已删除或设为私密。' : 'This YouTube video is missing, removed or private.',
      101: embedMessage,
      150: embedMessage,
      153: zh ? 'YouTube 无法验证嵌入来源，请检查页面来源和 Referer 设置。' : 'YouTube could not verify the embed origin. Check the page origin and Referer settings.',
    }
    const message = messages[code ?? -1] ?? (zh ? 'YouTube 播放器无法加载，请检查网络后重试。' : 'YouTube could not load. Check your connection and retry.')
    toast.add({ title: 'YouTube', message: `${message} (${code ?? 'API'})`, type: 'error', duration: 10000 })
    const now = player.nowPlaying
    if (now?.queueId) {
      player.reportPlayback('playback.error', {
        playEpoch: now.playEpoch,
        queueId: now.queueId,
        code: 'stream-unavailable' satisfies PlaybackErrorCode,
      })
    }
  }

  function onPlayerStateChange(event: { data: number }) {
    // YouTube can emit BUFFERING after a terminal error; keep that failure visible.
    if (destroyed || failed) return
    const YT = (window as YouTubeHost).YT
    if (!YT) return
    if (event.data === YT.PlayerState.PLAYING) {
      pictureStatus.value = 'playing'
      autoplayPending = false
      needsUserGesture.value = false
      player.isBuffering = false
      player.isErrorState = false
      bufferingReported = false
      if (bufferingTimeout) clearTimeout(bufferingTimeout)
      bufferingTimeout = undefined
      const now = player.nowPlaying
      if (now?.queueId) {
        player.reportPlayback('playback.started', {
          playEpoch: now.playEpoch,
          queueId: now.queueId,
          positionMs: Math.round((ytPlayer?.getCurrentTime() ?? 0) * 1000),
          clientTime: player.serverNow(),
          durationMs: Math.round((ytPlayer?.getDuration() ?? 0) * 1000),
        })
      }
      if (syncInterval) clearInterval(syncInterval)
      syncInterval = setInterval(() => {
        player.setPlaybackPosition(Math.round((ytPlayer?.getCurrentTime() ?? 0) * 1000))
      }, 250)
    } else if (event.data === YT.PlayerState.BUFFERING) {
      pictureStatus.value = 'stalled'
      player.isBuffering = true
      if (bufferingTimeout) clearTimeout(bufferingTimeout)
      bufferingReported = false
      bufferingTimeout = setTimeout(() => {
        if (destroyed || !player.isBuffering || bufferingReported) return
        bufferingReported = true
        const now = player.nowPlaying
        if (now?.queueId) {
          player.reportPlayback('playback.stalled', {
            playEpoch: now.playEpoch,
            queueId: now.queueId,
            positionMs: Math.round((ytPlayer?.getCurrentTime() ?? 0) * 1000),
          })
        }
      }, 3000)
    } else if (event.data === YT.PlayerState.PAUSED) {
      pictureStatus.value = 'playing'
      if (syncInterval) clearInterval(syncInterval)
      syncInterval = undefined
      player.isBuffering = false
      if (autoplayPending && !player.isPaused) {
        if (autoplayTimeout) clearTimeout(autoplayTimeout)
        autoplayTimeout = setTimeout(() => {
          if (autoplayPending && !player.isPaused && !destroyed) needsUserGesture.value = true
        }, 500)
      }
    } else if (event.data === YT.PlayerState.ENDED) {
      if (syncInterval) clearInterval(syncInterval)
      syncInterval = undefined
      player.isBuffering = false
      autoplayPending = false
      const now = player.nowPlaying
      if (now?.queueId) player.reportPlayback('playback.ended', { playEpoch: now.playEpoch, queueId: now.queueId })
    }
  }

  function enableSound() {
    if (!ytPlayer) return
    failed = false
    pictureStatus.value = 'loading'
    player.isErrorState = false
    autoplayPending = true
    ytPlayer.playVideo()
    needsUserGesture.value = false
  }

  watch([
    () => player.nowPlaying?.music?.embedId,
    () => player.nowPlaying?.playEpoch,
    () => player.nowPlaying?.queueId,
  ], ([embedId]) => loadCurrentVideo(embedId))

  watch(effectiveVolume, (volume) => {
    if (ready) ytPlayer?.setVolume(volume)
  })

  watch(() => player.isPaused, (paused) => {
    if (!ytPlayer || !currentVideoId || failed) return
    if (paused) {
      ytPlayer.pauseVideo()
    } else {
      autoplayPending = true
      ytPlayer.playVideo()
    }
  })

  watch(() => player.forceNextSyncSeek, (shouldSeek) => {
    if (shouldSeek) seekToRoomPosition()
  })

  onMounted(async () => {
    try {
      const YT = await loadYouTubeAPI()
      if (destroyed) return
      ytPlayer = new YT.Player(options.containerId, {
        width: options.width ?? '1',
        height: options.height ?? '1',
        videoId: player.nowPlaying?.music?.embedId,
        playerVars: {
          autoplay: 0, // onReady applies volume before starting playback.
          controls: options.controls ?? 0,
          disablekb: 1,
          enablejsapi: 1,
          origin: window.location.origin,
          rel: 0,
        },
        events: {
          onReady: () => {
            if (destroyed) return
            ready = true
            ytPlayer?.setVolume(effectiveVolume.value)
            loadCurrentVideo(player.nowPlaying?.music?.embedId)
          },
          onStateChange: onPlayerStateChange,
          onError: (event) => reportError(event.data),
        },
      })
    } catch {
      reportError()
    }
  })

  onUnmounted(() => {
    destroyed = true
    clearPlaybackTimers()
    ytPlayer?.destroy()
    ytPlayer = undefined
    player.isBuffering = false
    player.isErrorState = false
  })

  return { needsUserGesture, effectiveVolume, enableSound, pictureStatus }
}
