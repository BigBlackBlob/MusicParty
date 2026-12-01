<template>
  <div class="youtube-player-host">
    <div id="yt-player-container"></div>
  </div>
  <button
    v-if="needsUserGesture"
    type="button"
    class="fixed bottom-24 left-1/2 z-[var(--z-toast)] -translate-x-1/2 rounded-full bg-primary px-5 py-3 text-sm font-black text-on-primary shadow-xl shadow-black/20"
    @click="enableSound"
  >
    {{ ui.locale === 'zh' ? '点击启用声音' : 'Tap to enable sound' }}
  </button>
</template>

<script setup lang="ts">
import { useYouTubeIframeEngine } from '../composables/useYouTubeIframeEngine'
import { useUiStore } from '../stores/ui'

// The hidden YouTube channel: the iframe renders a 1x1 player that only
// carries audio. Visible video playback lives in VideoEmbedPlayerAdapter.
const ui = useUiStore()
const { needsUserGesture, enableSound } = useYouTubeIframeEngine({
  containerId: 'yt-player-container',
  width: '1',
  height: '1',
  controls: 0,
})
</script>

<style scoped>
.youtube-player-host {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
  overflow: hidden;
}
</style>
