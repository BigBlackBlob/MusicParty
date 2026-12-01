<template>
  <RoomVideoFrame
    :status="pictureStatus"
    :needs-gesture="needsUserGesture"
    :gesture-label="ui.locale === 'zh' ? '点击启用声音' : 'Tap to enable sound'"
    @gesture="enableSound"
  >
    <div class="video-embed-player-host">
      <div id="yt-video-player-container"></div>
    </div>
  </RoomVideoFrame>
</template>

<script setup lang="ts">
import { useYouTubeIframeEngine } from '../composables/useYouTubeIframeEngine'
import { useUiStore } from '../stores/ui'
import RoomVideoFrame from './video/RoomVideoFrame.vue'

// The visible video channel: the room renders the picture for everyone, and
// the embedded player also carries the shared audio for this track.
//
// The embedded controls stay off on purpose. The room clock is authoritative
// for pause, seek and playback state, so a local YouTube control would fight
// the shared state instead of driving it.
const ui = useUiStore()
const { needsUserGesture, enableSound, pictureStatus } = useYouTubeIframeEngine({
  containerId: 'yt-video-player-container',
  width: '320',
  height: '180',
  controls: 0,
})
</script>

<style scoped>
.video-embed-player-host,
.video-embed-player-host :deep(iframe) {
  width: 100%;
  height: 100%;
  border: 0;
}
</style>
