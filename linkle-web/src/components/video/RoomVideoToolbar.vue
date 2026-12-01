<template>
  <div class="room-video-toolbar" :class="{ 'room-video-toolbar--float': draggable }">
    <span
      v-if="draggable"
      class="room-video-toolbar__handle material-symbols-outlined"
      :title="ui.locale === 'zh' ? '拖动画面' : 'Drag picture'"
      aria-hidden="true"
      @pointerdown="$emit('drag', $event)"
    >drag_indicator</span>
    <button
      v-if="!layoutStore.isEditMode"
      type="button"
      :aria-label="layoutLabel"
      :title="layoutLabel"
      @click="videoView.toggleLayout()"
    >
      <span class="material-symbols-outlined" aria-hidden="true">{{ draggable ? 'dock_to_right' : 'picture_in_picture_alt' }}</span>
    </button>
    <button type="button" :aria-label="hideLabel" :title="hideLabel" @click="videoView.collapsed = true">
      <span class="material-symbols-outlined" aria-hidden="true">remove</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useVideoViewStore } from '../../domains/playback/videoView'
import { useLayoutStore } from '../../stores/layout'
import { useUiStore } from '../../stores/ui'

const props = defineProps<{ draggable?: boolean }>()
defineEmits<{ drag: [event: PointerEvent] }>()

const ui = useUiStore()
const layoutStore = useLayoutStore()
const videoView = useVideoViewStore()
const layoutLabel = computed(() => props.draggable
  ? (ui.locale === 'zh' ? '停靠画面' : 'Dock picture')
  : (ui.locale === 'zh' ? '浮动画面' : 'Float picture'))
const hideLabel = computed(() => ui.locale === 'zh' ? '收起画面' : 'Hide picture')
</script>

<style scoped>
.room-video-toolbar {
  display: flex;
  height: 36px;
  align-items: center;
  justify-content: flex-end;
  background: #000;
  color: #fff;
}

.room-video-toolbar button,
.room-video-toolbar__handle {
  display: grid;
  width: 36px;
  height: 36px;
  place-items: center;
  pointer-events: auto;
}

.room-video-toolbar button:hover,
.room-video-toolbar button:focus-visible {
  color: var(--accent);
  background: var(--surface-control-hover);
}

.room-video-toolbar .material-symbols-outlined {
  font-size: 18px;
}

.room-video-toolbar__handle {
  margin-inline-end: auto;
  cursor: grab;
  touch-action: none;
}

.room-video-toolbar__handle:active {
  cursor: grabbing;
}

/* Float controls stay in the viewport gutter outside the desktop grid. */
.room-video-toolbar--float {
  flex: 0 0 var(--float-edge-control-width);
  flex-direction: column;
  height: auto;
}

.room-video-toolbar--float button,
.room-video-toolbar--float .room-video-toolbar__handle {
  width: 100%;
  height: min(36px, calc(var(--float-picture-width) * 9 / 48));
}

.room-video-toolbar--float .room-video-toolbar__handle {
  margin: 0 0 auto;
}
</style>
