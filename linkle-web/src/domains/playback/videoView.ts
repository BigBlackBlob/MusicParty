import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'
import type { LayoutColumn } from '../../stores/layout'

/**
 * Where the room picture is shown.
 *
 * - `float`: the picture floats in a corner of the desktop room as a small
 *   picture-in-picture window.
 * - `docked`: the picture takes over the columns that hold the lyrics and the
 *   queue, so the room reads as a player with the playback module next to it.
 *
 * The layout is a personal, local preference. It never travels to the room:
 * the audio or video intent (`preferredStream`) is what the room shares, and
 * the two must not be mixed up.
 */
export type VideoLayout = 'float' | 'docked'

/** The corner a floating picture snaps to. */
export type VideoFloatCorner = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left'

/**
 * The places in the layout that can host the picture.
 *
 * - `stage`: the desktop docked column.
 * - `mobile-now`: the top of the phone "now playing" view.
 */
export type VideoSlotName = 'stage' | 'mobile-now'

/** What the picture itself is doing, independent of the room playback state. */
export type PictureStatus = 'loading' | 'playing' | 'stalled' | 'failed'

export interface VideoSlot {
  name: VideoSlotName
  el: HTMLElement
  /** A slot that is mounted but covered (for example by the lyrics overlay). */
  active: boolean
}

export const VIDEO_LAYOUT_STORAGE_KEY = 'mp_video_layout'
export const VIDEO_FLOAT_CORNER_STORAGE_KEY = 'mp_video_float_corner'

const VIDEO_FLOAT_CORNERS: readonly VideoFloatCorner[] = ['bottom-right', 'bottom-left', 'top-right', 'top-left']

function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // The preference stays active for this session if storage is unavailable.
  }
}

/**
 * Local view state for the room picture.
 *
 * The media element itself is mounted once by the playback engines and never
 * moves in the DOM: an embedded YouTube player reloads (and drops the room
 * audio it carries) when it is re-parented. The layout instead registers
 * *slots* — ordinary flow elements that reserve a 16:9 box — and the picture
 * frame lays itself over the active slot. The layout therefore owns the safe
 * rectangle, and the picture can never land on a control outside of it.
 */
export const useVideoViewStore = defineStore('video-view', () => {
  const storedLayout = readStored(VIDEO_LAYOUT_STORAGE_KEY)
  const layout = ref<VideoLayout>(storedLayout === 'docked' || storedLayout === 'theater' ? 'docked' : 'float')
  const storedCorner = readStored(VIDEO_FLOAT_CORNER_STORAGE_KEY)
  const floatCorner = ref<VideoFloatCorner>(VIDEO_FLOAT_CORNERS.find(corner => corner === storedCorner) ?? 'bottom-right')
  const collapsed = ref(false)
  /** How many visible picture engines are mounted (zero or one in practice). */
  const pictureCount = ref(0)
  const slots = shallowRef<VideoSlot[]>([])
  const mobileGestureTarget = shallowRef<HTMLElement | null>(null)
  const desktopControlTarget = shallowRef<HTMLElement | null>(null)

  const pictureActive = computed(() => pictureCount.value > 0)
  const isDocked = computed(() => layout.value === 'docked' && pictureActive.value && !collapsed.value)

  function setLayout(value: VideoLayout): void {
    layout.value = value
    collapsed.value = false
  }

  function toggleLayout(): void {
    setLayout(layout.value === 'docked' ? 'float' : 'docked')
  }

  function setFloatCorner(value: VideoFloatCorner): void {
    if (VIDEO_FLOAT_CORNERS.includes(value)) floatCorner.value = value
  }

  function pictureMounted(): void {
    pictureCount.value += 1
  }

  function pictureUnmounted(): void {
    pictureCount.value = Math.max(0, pictureCount.value - 1)
    if (pictureCount.value === 0) collapsed.value = false
  }

  function registerSlot(slot: VideoSlot): void {
    slots.value = [...slots.value.filter(existing => existing.el !== slot.el), slot]
  }

  function updateSlot(el: HTMLElement, active: boolean): void {
    if (!slots.value.some(slot => slot.el === el)) return
    slots.value = slots.value.map(slot => (slot.el === el ? { ...slot, active } : slot))
  }

  function unregisterSlot(el: HTMLElement): void {
    slots.value = slots.value.filter(slot => slot.el !== el)
  }

  /** The most recently registered active slot with the given name. */
  function activeSlot(name: VideoSlotName): VideoSlot | undefined {
    for (let index = slots.value.length - 1; index >= 0; index -= 1) {
      const slot = slots.value[index]
      if (slot?.name === name && slot.active) return slot
    }
    return undefined
  }

  watch(layout, value => writeStored(VIDEO_LAYOUT_STORAGE_KEY, value))
  watch(floatCorner, value => writeStored(VIDEO_FLOAT_CORNER_STORAGE_KEY, value))

  return {
    layout,
    floatCorner,
    collapsed,
    mobileGestureTarget,
    desktopControlTarget,
    pictureActive,
    isDocked,
    setLayout,
    toggleLayout,
    setFloatCorner,
    pictureMounted,
    pictureUnmounted,
    registerSlot,
    updateSlot,
    unregisterSlot,
    activeSlot,
  }
})

/** Insert one stage at the first replaced column and keep the playback columns in order. */
export function dockedColumns(columns: readonly LayoutColumn[]): (LayoutColumn | { stage: true; widthPercent: number })[] {
  const stage = { stage: true as const, widthPercent: 0 }
  const result: ReturnType<typeof dockedColumns> = []
  let stageInserted = false
  for (const column of columns) {
    if (column.modules.includes('nowplaying')) {
      result.push(column)
    } else {
      if (!stageInserted) result.push(stage)
      stageInserted = true
      stage.widthPercent += column.widthPercent
    }
  }
  if (!stageInserted) {
    stage.widthPercent = 100
    result.push(stage)
  }
  return result
}

/**
 * Picks the corner nearest to a point, so a dragged picture snaps to the
 * closest corner of the viewport when it is released.
 */
export function nearestFloatCorner(x: number, y: number, viewportWidth: number, viewportHeight: number): VideoFloatCorner {
  const right = x >= viewportWidth / 2
  const bottom = y >= viewportHeight / 2
  if (bottom) return right ? 'bottom-right' : 'bottom-left'
  return right ? 'top-right' : 'top-left'
}

/**
 * Intersects a slot rectangle with the rectangles of its clipping ancestors.
 *
 * A slot inside a scrolling panel can scroll partly out of view. The picture
 * frame is laid over the slot from outside of that panel, so it has to be cut
 * to the same visible area, or it would spill over the panel header.
 */
export function visibleRect(
  rect: { left: number; top: number; right: number; bottom: number },
  clips: ReadonlyArray<{ left: number; top: number; right: number; bottom: number }>,
): { left: number; top: number; right: number; bottom: number } {
  let { left, top, right, bottom } = rect
  for (const clip of clips) {
    left = Math.max(left, clip.left)
    top = Math.max(top, clip.top)
    right = Math.min(right, clip.right)
    bottom = Math.min(bottom, clip.bottom)
  }
  return { left, top, right: Math.max(left, right), bottom: Math.max(top, bottom) }
}
