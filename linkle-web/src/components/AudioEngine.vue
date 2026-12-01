<template>
  <VideoEmbedPlayerAdapter v-if="engines.includes('video-embed')" />
  <NativeAudioPlayerAdapter v-if="engines.includes('native-audio')" @youtube-fallback="useYouTubeFallback" />
  <NativeVideoPlayerAdapter v-if="engines.includes('native-video')" />
  <YouTubePlayerAdapter v-if="engines.includes('youtube-embed')" />
  <SoundCloudPlayerAdapter v-if="engines.includes('soundcloud-widget')" />
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { resolvePlaybackEngines } from '../utils/audioEngine'
import { useRoomRuntimeStore } from '../domains/realtime/roomRuntimeStore'
import NativeAudioPlayerAdapter from './NativeAudioPlayerAdapter.vue'
import NativeVideoPlayerAdapter from './NativeVideoPlayerAdapter.vue'
import SoundCloudPlayerAdapter from './SoundCloudPlayerAdapter.vue'
import VideoEmbedPlayerAdapter from './VideoEmbedPlayerAdapter.vue'
import YouTubePlayerAdapter from './YouTubePlayerAdapter.vue'

// Mount only the active engines so inactive timers cannot overwrite their
// state.
//
// A split media source mounts two engines at once: Bilibili delivers the
// picture and the sound as separate tracks, so the audio engine keeps playing
// the sound while the video engine renders the picture alongside it.
const runtime = useRoomRuntimeStore()
const playbackKey = computed(() => {
  const now = runtime.nowPlaying
  return now?.music.platform === 'youtube' ? `${now.queueId}:${now.playEpoch}:${now.music.id}` : ''
})
const fallbackKey = ref('')
const engines = computed(() => resolvePlaybackEngines({
  platform: runtime.nowPlaying?.music.platform,
  playerType: runtime.nowPlaying?.music.playerType,
  playbackKey: playbackKey.value,
  fallbackKey: fallbackKey.value,
  hasSeparateVideoTrack: Boolean(runtime.nowPlaying?.music.videoUrl),
}))
watch(playbackKey, () => { fallbackKey.value = '' })
const useYouTubeFallback = () => { fallbackKey.value = playbackKey.value }
</script>
