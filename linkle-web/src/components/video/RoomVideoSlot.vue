<template>
  <div
    ref="slotRef"
    class="room-video-slot"
    :data-video-slot="name"
  >
    <slot />
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useVideoViewStore, type VideoSlotName } from '../../domains/playback/videoView'

// A place in the layout that can host the room picture.
//
// The slot is an ordinary flow element that reserves a 16:9 box, so the layout
// decides where the picture goes and what stays next to it. The picture frame
// lays itself over the active slot; the slot content is only what shows while
// the picture is not drawn yet.
const props = withDefaults(defineProps<{
  name: VideoSlotName
  /** A slot that is covered (for example by an overlay) hands the picture back. */
  active?: boolean
}>(), {
  active: true,
})

const videoView = useVideoViewStore()
const slotRef = ref<HTMLElement | null>(null)

onMounted(() => {
  if (slotRef.value) videoView.registerSlot({ name: props.name, el: slotRef.value, active: props.active })
})

watch(() => props.active, (active) => {
  if (slotRef.value) videoView.updateSlot(slotRef.value, active)
})

// Unregistering before the leave transition runs hides the picture at once,
// instead of leaving it over a page that is fading out.
onBeforeUnmount(() => {
  if (slotRef.value) videoView.unregisterSlot(slotRef.value)
})
</script>

<style scoped>
.room-video-slot {
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  background: #000;
}
</style>
