<template>
  <div
    ref="frameRef"
    class="room-video-frame"
    :class="[
      'is-' + mode,
      { 'is-left': videoView.floatCorner.endsWith('left'), 'is-top': videoView.floatCorner.startsWith('top') },
    ]"
    :style="frameStyle"
    :data-video-mode="mode"
    :aria-hidden="mode === 'hidden' ? true : undefined"
    :inert="mode === 'hidden'"
  >
    <div class="room-video-frame__picture">
      <div class="room-video-frame__media" inert>
        <slot />
      </div>
      <div v-if="statusCopy && !needsGesture" class="room-video-frame__status" role="status">
        <span class="material-symbols-outlined" aria-hidden="true">{{ statusCopy.icon }}</span>
        <span>
          {{ statusCopy.title }}
          <small v-if="statusCopy.detail">{{ statusCopy.detail }}</small>
        </span>
      </div>
      <button
        v-if="needsGesture && mode !== 'hidden'"
        type="button"
        class="room-video-gesture room-video-gesture--inline"
        @click="emit('gesture')"
      >
        <span class="material-symbols-outlined" aria-hidden="true">touch_app</span>
        {{ gestureLabel }}
      </button>
    </div>

    <RoomVideoToolbar v-if="mode === 'float'" draggable @drag="startDrag" />
  </div>

  <Teleport v-if="videoView.desktopControlTarget && !isMobileLayout && videoView.collapsed" :to="videoView.desktopControlTarget">
    <button
      v-if="!splitTrack && needsGesture"
      type="button"
      class="room-video-gesture"
      @click="emit('gesture')"
    >{{ gestureLabel }}</button>
    <button type="button" class="room-video-restore" :title="restoreLabel" @click="videoView.collapsed = false">
      <span class="material-symbols-outlined" aria-hidden="true">movie</span>
      {{ restoreLabel }}
    </button>
  </Teleport>

  <!-- Embedded sound still needs a tap when its picture is off the current tab. -->
  <Teleport v-if="videoView.mobileGestureTarget && isMobileLayout && !splitTrack && needsGesture && mode === 'hidden'" :to="videoView.mobileGestureTarget">
    <button
      type="button"
      class="room-video-gesture"
      data-video-gesture="detached"
      @click="emit('gesture')"
    >{{ gestureLabel }}</button>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useUiStore } from '../../stores/ui'
import { useIsMobileLayout } from '../../composables/useIsMobileLayout'
import { nearestFloatCorner, useVideoViewStore, visibleRect, type PictureStatus } from '../../domains/playback/videoView'
import RoomVideoToolbar from './RoomVideoToolbar.vue'

defineOptions({ inheritAttrs: false })

const props = defineProps<{
  status: PictureStatus
  needsGesture: boolean
  gestureLabel: string
  splitTrack?: boolean
}>()
const emit = defineEmits<{ gesture: [] }>()

const ui = useUiStore()
const videoView = useVideoViewStore()
const isMobileLayout = useIsMobileLayout()
const frameRef = ref<HTMLElement | null>(null)

const zh = computed(() => ui.locale === 'zh')
const restoreLabel = computed(() => zh.value ? '显示画面' : 'Show picture')
const statusCopy = computed(() => {
  if (props.status === 'failed') {
    return {
      icon: 'videocam_off',
      title: zh.value ? '画面无法播放' : 'Picture unavailable',
      detail: props.splitTrack ? (zh.value ? '声音继续播放' : 'Sound keeps playing') : '',
    }
  }
  if (props.status === 'loading') {
    return { icon: 'hourglass_empty', title: zh.value ? '画面加载中' : 'Loading picture' }
  }
  if (props.status === 'stalled') {
    return { icon: 'hourglass_empty', title: zh.value ? '画面缓冲中' : 'Buffering picture' }
  }
  return null
})

const anchorSlot = computed(() => {
  if (isMobileLayout.value) return videoView.activeSlot('mobile-now')
  return videoView.isDocked ? videoView.activeSlot('stage') : undefined
})

const mode = computed(() => {
  if (anchorSlot.value) return 'anchored'
  return isMobileLayout.value || videoView.collapsed ? 'hidden' : 'float'
})

const anchorStyle = ref<Record<string, string>>({})
const dragOffset = ref<{ x: number; y: number } | null>(null)
const floatPosition = ref<{ left: number; top: number } | null>(null)
const frameStyle = computed(() => {
  if (mode.value === 'hidden') {
    return { left: '-200vw', top: '0px', width: '320px', height: '180px' }
  }
  if (mode.value === 'anchored') return anchorStyle.value
  if (mode.value === 'float') {
    return {
      ...(floatPosition.value
        ? { left: floatPosition.value.left + 'px', top: floatPosition.value.top + 'px', right: 'auto', bottom: 'auto' }
        : {}),
      ...(dragOffset.value ? { transform: 'translate(' + dragOffset.value.x + 'px, ' + dragOffset.value.y + 'px)' } : {}),
    }
  }
  return {}
})

const FLOAT_GAP = 8
const cssPixels = (styles: CSSStyleDeclaration, property: string, fallback: number) => {
  const value = Number.parseFloat(styles.getPropertyValue(property))
  return Number.isFinite(value) ? value : fallback
}

function updateFloatPosition() {
  if (mode.value !== 'float' || !frameRef.value) return
  const frame = frameRef.value
  const width = frame.offsetWidth
  const height = frame.offsetHeight
  if (!width || !height) return

  const styles = getComputedStyle(frame)
  const topBoundary = cssPixels(styles, '--top-bar-height', 64)
    + cssPixels(styles, '--spacing-sm', 8)
  const bottomBoundary = Math.min(
    cssPixels(styles, '--bottom-dock-height', 0),
    window.innerHeight * 0.22,
  )
  const minTop = videoView.floatCorner.startsWith('top') ? topBoundary : 0
  const maxTop = Math.max(minTop, window.innerHeight - bottomBoundary - height)
  const maxLeft = Math.max(0, window.innerWidth - width)
  const desired = {
    left: videoView.floatCorner.endsWith('left') ? 4 : maxLeft - 4,
    top: videoView.floatCorner.startsWith('top') ? minTop : maxTop,
  }
  const interactive = Array.from(document.querySelectorAll<HTMLElement>('button, [role="button"], a, input'))
    .filter(element => !frame.contains(element))
    .map(element => element.getBoundingClientRect())
    .filter(rect => rect.width > 0 && rect.height > 0)
  const clamp = (value: number, lower: number, upper: number) => Math.min(upper, Math.max(lower, value))
  const intersects = (left: number, top: number, rect: DOMRect) => (
    left < rect.right && left + width > rect.left && top < rect.bottom && top + height > rect.top
  )
  const xCandidates = new Set<number>([desired.left, 4, maxLeft - 4])
  const yCandidates = new Set<number>([desired.top, minTop, maxTop])
  for (const rect of interactive) {
    xCandidates.add(clamp(rect.right + FLOAT_GAP, 4, maxLeft - 4))
    xCandidates.add(clamp(rect.left - width - FLOAT_GAP, 4, maxLeft - 4))
    yCandidates.add(clamp(rect.bottom + FLOAT_GAP, minTop, maxTop))
    yCandidates.add(clamp(rect.top - height - FLOAT_GAP, minTop, maxTop))
  }
  const candidates = [...xCandidates].flatMap(left => [...yCandidates].map(top => ({ left, top })))
  const safe = candidates.filter(candidate => interactive.every(rect => !intersects(candidate.left, candidate.top, rect)))
  const nearest = (safe.length ? safe : candidates).sort((a, b) => {
    const distance = (candidate: { left: number; top: number }) => Math.hypot(candidate.left - desired.left, candidate.top - desired.top)
    return distance(a) - distance(b)
  })[0]
  if (!nearest) return
  if (!floatPosition.value || floatPosition.value.left !== nearest.left || floatPosition.value.top !== nearest.top) {
    floatPosition.value = nearest
  }
}

let floatFrame = 0
let floatObserver: MutationObserver | null = null
function scheduleFloatPosition() {
  if (floatFrame) return
  floatFrame = requestAnimationFrame(() => {
    floatFrame = 0
    updateFloatPosition()
  })
}

watch([mode, () => videoView.floatCorner], () => {
  floatPosition.value = null
  scheduleFloatPosition()
})
onMounted(() => {
  window.addEventListener('resize', scheduleFloatPosition)
  window.addEventListener('scroll', scheduleFloatPosition, true)
  floatObserver = new MutationObserver(scheduleFloatPosition)
  floatObserver.observe(document.body, { subtree: true, childList: true })
  scheduleFloatPosition()
})

// Keep the media under the same DOM parent. An iframe reloads when moved,
// taking the room audio with it. The frame follows the slot instead.
watch(anchorSlot, (slot, previous, onCleanup) => {
  if (slot?.el !== previous?.el) anchorStyle.value = {}
  if (!slot) return

  const { el: element } = slot
  const clips: HTMLElement[] = []
  for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    const style = getComputedStyle(parent)
    if (style.overflowX !== 'visible' || style.overflowY !== 'visible') clips.push(parent)
  }
  const radius = getComputedStyle(element).borderRadius
  let frame = 0
  let last = ''

  function tick() {
    const rect = element.getBoundingClientRect()
    const visible = visibleRect(rect, [
      { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight },
      ...clips.map(ancestor => ancestor.getBoundingClientRect()),
    ])
    const inset = [
      Math.max(0, visible.top - rect.top),
      Math.max(0, rect.right - visible.right),
      Math.max(0, rect.bottom - visible.bottom),
      Math.max(0, visible.left - rect.left),
    ].map(value => value.toFixed(2) + 'px').join(' ')
    const next = {
      left: rect.left.toFixed(2) + 'px',
      top: rect.top.toFixed(2) + 'px',
      width: rect.width.toFixed(2) + 'px',
      height: rect.height.toFixed(2) + 'px',
      clipPath: 'inset(' + inset + ' round ' + radius + ')',
      visibility: visible.right > visible.left && visible.bottom > visible.top ? 'visible' : 'hidden',
    }
    const key = Object.values(next).join(' ')
    if (last !== key) {
      anchorStyle.value = next
      last = key
    }
    frame = requestAnimationFrame(tick)
  }

  tick()
  onCleanup(() => cancelAnimationFrame(frame))
}, { flush: 'post', immediate: true })

let dragStart: { x: number; y: number; id: number; box: DOMRect } | null = null

function startDrag(event: PointerEvent) {
  if (event.button !== 0 || dragStart || !frameRef.value) return
  event.preventDefault()
  dragStart = { x: event.clientX, y: event.clientY, id: event.pointerId, box: frameRef.value.getBoundingClientRect() }
  window.addEventListener('pointermove', onDrag)
  window.addEventListener('pointerup', endDrag)
  window.addEventListener('pointercancel', cancelDrag)
}

function onDrag(event: PointerEvent) {
  if (!dragStart || event.pointerId !== dragStart.id) return
  const { x, y, box } = dragStart
  dragOffset.value = {
    x: Math.min(window.innerWidth - box.right, Math.max(-box.left, event.clientX - x)),
    y: Math.min(window.innerHeight - box.bottom, Math.max(floatTopBoundary() - box.top, event.clientY - y)),
  }
}

function floatTopBoundary() {
  if (!frameRef.value) return 0
  const styles = getComputedStyle(frameRef.value)
  return cssPixels(styles, '--top-bar-height', 64)
    + cssPixels(styles, '--spacing-sm', 8)
}

function endDrag(event: PointerEvent) {
  if (!dragStart || event.pointerId !== dragStart.id) return
  if (Math.hypot(event.clientX - dragStart.x, event.clientY - dragStart.y) > 8) {
    videoView.setFloatCorner(nearestFloatCorner(event.clientX, event.clientY, window.innerWidth, window.innerHeight))
  }
  cancelDrag()
}

function cancelDrag() {
  window.removeEventListener('pointermove', onDrag)
  window.removeEventListener('pointerup', endDrag)
  window.removeEventListener('pointercancel', cancelDrag)
  dragStart = null
  dragOffset.value = null
}

watch(mode, () => cancelDrag())
onMounted(() => videoView.pictureMounted())
onUnmounted(() => {
  cancelDrag()
  videoView.pictureUnmounted()
  floatPosition.value = null
  window.removeEventListener('resize', scheduleFloatPosition)
  window.removeEventListener('scroll', scheduleFloatPosition, true)
  floatObserver?.disconnect()
  floatObserver = null
  if (floatFrame) cancelAnimationFrame(floatFrame)
})
</script>

<style scoped>
.room-video-frame {
  position: fixed;
  z-index: 30;
  pointer-events: none;
}

.room-video-frame.is-hidden {
  top: 0;
  left: -320px;
  width: 320px;
  visibility: hidden;
}

.room-video-frame.is-anchored {
  visibility: hidden;
}

.room-video-frame.is-float {
  --float-bottom: min(var(--bottom-dock-height), 22dvh);
  --float-top: calc(var(--top-bar-height) + var(--spacing-sm));
  --float-edge-control-width: 28px;
  --float-picture-width: min(320px, calc(100vw - 2 * var(--spacing-md)), max(0px, (var(--app-height) - var(--float-top) - var(--float-bottom)) * 16 / 9));
  display: flex;
  right: 4px;
  bottom: var(--float-bottom);
  width: calc(var(--float-picture-width) + var(--float-edge-control-width));
  overflow: hidden;
  border-radius: var(--radius-md);
  background: #000;
  box-shadow: 0 4px 8px rgb(0 0 0 / 55%);
}

.room-video-frame.is-float.is-top {
  top: var(--float-top);
  bottom: auto;
}

.room-video-frame.is-float.is-left {
  right: auto;
  left: 4px;
  flex-direction: row-reverse;
}

.room-video-frame__picture {
  position: relative;
  width: 100%;
  min-width: 0;
  aspect-ratio: 16 / 9;
  background: #000;
}

.is-float .room-video-frame__picture {
  width: var(--float-picture-width);
}

.is-anchored .room-video-frame__picture {
  height: 100%;
}

.room-video-frame__media,
.room-video-frame__status {
  position: absolute;
  inset: 0;
}

.room-video-frame__status {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-sm);
  padding: var(--spacing-sm);
  background: rgb(0 0 0 / 80%);
  color: #fff;
  font-size: 13px;
}

.room-video-frame__status small {
  display: block;
  margin-top: 4px;
  font-size: 11px;
}

.room-video-gesture,
.room-video-restore {
  display: inline-flex;
  min-height: 36px;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border-radius: var(--radius-sm);
  padding: 4px 8px;
  background: #000;
  color: var(--accent);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.room-video-gesture .material-symbols-outlined,
.room-video-restore .material-symbols-outlined {
  font-size: 18px;
}

.room-video-gesture:hover,
.room-video-restore:hover {
  background: var(--surface-control-hover);
}

.room-video-gesture--inline {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  pointer-events: auto;
}
</style>
