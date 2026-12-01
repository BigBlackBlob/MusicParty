<template>
  <RoomVideoFrame
    :status="pictureStatus"
    :needs-gesture="needsUserGesture"
    :gesture-label="ui.locale === 'zh' ? '点击播放画面' : 'Tap to show the picture'"
    :split-track="isSplitTrack"
    @gesture="safePlay"
  >
    <video
      ref="videoRef"
      class="native-video-player-host__media"
      :src="videoSrc"
      :muted="isSplitTrack"
      crossorigin="anonymous"
      preload="auto"
      playsinline
      @loadstart="pictureStatus = 'loading'"
      @error="onError"
      @waiting="onStalled"
      @stalled="onStalled"
      @playing="onPlaying"
      @ended="onEnded"
      @canplay="onCanPlay"
    ></video>
  </RoomVideoFrame>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useAudioPlayerAdapter } from '../composables/useAudioPlayerAdapter'
import { useUiStore } from '../stores/ui'
import { useToastStore } from '../stores/toast'
import { getEffectiveVolume } from '../utils/playbackVolume'
import { type PictureStatus } from '../domains/playback/videoView'
import RoomVideoFrame from './video/RoomVideoFrame.vue'

// The native video engine renders a direct video URL with a plain <video>
// element.
//
// It serves two kinds of source:
//
//   - A direct video link, where the video carries its own sound. The engine
//     is the only engine and owns the whole playback lifecycle.
//   - A split source such as Bilibili, where the picture arrives in its own
//     field and the sound plays through the native audio engine. The video is
//     then muted and follows the room clock instead of driving it.
const player = useAudioPlayerAdapter()
const ui = useUiStore()
const toast = useToastStore()

const videoRef = ref<HTMLVideoElement | null>(null)
const needsUserGesture = ref(false)
const pictureStatus = ref<PictureStatus>('loading')

// A separate video field means the picture is a track of its own, so the
// sound lives somewhere else.
const isSplitTrack = computed(() => Boolean(player.nowPlaying?.music?.videoUrl))
const videoSrc = computed(() => {
  const music = player.nowPlaying?.music
  if (!music) return ''
  return isSplitTrack.value ? music.videoUrl || '' : music.url || ''
})
const effectiveVolume = computed(() => {
  if (isSplitTrack.value) return 0
  return getEffectiveVolume(
    ui.volume,
    ui.getPlatformVolumeOffset(player.nowPlaying?.music?.platform),
  )
})

let syncInterval: ReturnType<typeof setInterval> | undefined
let destroyed = false

function clearSync() {
  if (syncInterval) clearInterval(syncInterval)
  syncInterval = undefined
}

function seekToRoomPosition() {
  const media = videoRef.value
  if (!media) return
  const targetMs = player.getCurrentProgress()
  if (!Number.isFinite(targetMs) || targetMs < 0) return
  try {
    if (media.readyState >= 1) media.currentTime = targetMs / 1000
  } catch {
    // A source without a seekable range simply keeps its position.
  }
  player.forceNextSyncSeek = false
}

async function safePlay() {
  const media = videoRef.value
  if (!media) return
  try {
    media.volume = effectiveVolume.value
    await media.play()
    needsUserGesture.value = false
    if (!isSplitTrack.value) {
      player.isErrorState = false
      player.isBuffering = false
    }
    startSync()
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotAllowedError') {
      needsUserGesture.value = true
      return
    }
    if (error instanceof DOMException && error.name === 'AbortError') return
    onError()
  }
}

// The picture follows the room clock. The position it reports back is the
// picture's own, which lags the audio track, so it never overwrites the
// shared playback position.
function startSync() {
  clearSync()
  syncInterval = setInterval(() => {
    const media = videoRef.value
    if (!media || media.paused) return
    if (!isSplitTrack.value) {
      // The engine drives the playback on its own, so it reports the position
      // it reached.
      player.setPlaybackPosition(Math.round(media.currentTime * 1000))
      return
    }
    const targetMs = player.getCurrentProgress()
    if (!Number.isFinite(targetMs) || targetMs < 0) return
    // A picture that drifts away from the room clock is pulled back, so the
    // two tracks stay together.
    if (Math.abs(media.currentTime * 1000 - targetMs) > 750) {
      try {
        if (media.readyState >= 1) media.currentTime = targetMs / 1000
      } catch {
        // A source without a seekable range simply keeps its position.
      }
    }
  }, isSplitTrack.value ? 1000 : 250)
}

function onCanPlay() {
  if (!isSplitTrack.value) player.isBuffering = false
  if (player.forceNextSyncSeek) seekToRoomPosition()
  if (player.isPaused) {
    if (pictureStatus.value !== 'failed') pictureStatus.value = 'playing'
    videoRef.value?.pause()
    return
  }
  void safePlay()
}

// A direct video link owns the whole playback lifecycle: it reports when the
// track started, stalled and ended. A split source leaves that to the audio
// engine, so the picture stays silent and a single track never produces two
// competing lifecycles.
function onPlaying() {
  pictureStatus.value = 'playing'
  if (isSplitTrack.value) return
  player.isBuffering = false
  const now = player.nowPlaying
  if (!now?.queueId) return
  player.reportPlayback('playback.started', {
    playEpoch: now.playEpoch,
    queueId: now.queueId,
    positionMs: Math.round((videoRef.value?.currentTime ?? 0) * 1000),
    clientTime: player.serverNow(),
    durationMs: Math.round((videoRef.value?.duration ?? 0) * 1000),
  })
}

function onStalled() {
  if (pictureStatus.value !== 'failed') pictureStatus.value = 'stalled'
  if (isSplitTrack.value) {
    // A picture that stalls is not a stalled track: the audio keeps playing.
    return
  }
  player.isBuffering = true
  const now = player.nowPlaying
  if (!now?.queueId) return
  player.reportPlayback('playback.stalled', {
    playEpoch: now.playEpoch,
    queueId: now.queueId,
    positionMs: Math.round((videoRef.value?.currentTime ?? 0) * 1000),
  })
}

function onEnded() {
  clearSync()
  if (isSplitTrack.value) return
  player.isBuffering = false
  const now = player.nowPlaying
  if (now?.queueId) player.reportPlayback('playback.ended', { playEpoch: now.playEpoch, queueId: now.queueId })
}

function onError() {
  pictureStatus.value = 'failed'
  clearSync()
  if (!isSplitTrack.value) {
    // The video is the only carrier of this track, so the track failed.
    player.isBuffering = false
    player.isErrorState = true
    const now = player.nowPlaying
    if (now?.queueId) {
      player.reportPlayback('playback.error', {
        playEpoch: now.playEpoch,
        queueId: now.queueId,
        code: 'stream-unavailable',
      })
    }
  }
  // A failed picture is reported either way: in a split source the sound may
  // still be playing, so the listener keeps the audio and loses the picture.
  toast.add({
    title: 'Video',
    message: ui.locale === 'zh' ? '视频流无法播放。' : 'The video stream could not be played.',
    type: 'error',
    duration: 10000,
  })
}

watch(effectiveVolume, (volume) => {
  if (videoRef.value) videoRef.value.volume = volume
})

watch(() => player.isPaused, (paused) => {
  const media = videoRef.value
  if (!media) return
  if (paused) {
    clearSync()
    media.pause()
    return
  }
  void safePlay()
})

watch(() => player.forceNextSyncSeek, (shouldSeek) => {
  if (shouldSeek) seekToRoomPosition()
})

watch(() => player.nowPlaying?.music?.id, () => {
  clearSync()
  needsUserGesture.value = false
  if (isSplitTrack.value) return
  player.isErrorState = false
  player.isBuffering = false
})

onMounted(() => {
  const media = videoRef.value
  if (!media) return
  media.volume = effectiveVolume.value
  if (!player.isPaused) void safePlay()
})

onUnmounted(() => {
  destroyed = true
  clearSync()
  void videoRef.value?.pause()
})

// The engine keeps the room clock authoritative; a drifting media element is
// corrected towards it instead of the other way around.
watch(() => player.nowPlaying?.playEpoch, () => {
  if (!destroyed) seekToRoomPosition()
})
</script>

<style scoped>
.native-video-player-host__media {
  width: 100%;
  height: 100%;
  display: block;
  background: #000;
}
</style>
