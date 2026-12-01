import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { LayoutColumn } from '../../stores/layout'
import { dockedColumns, nearestFloatCorner, useVideoViewStore, VIDEO_LAYOUT_STORAGE_KEY, VIDEO_FLOAT_CORNER_STORAGE_KEY } from './videoView'

beforeEach(() => setActivePinia(createPinia()))
afterEach(() => localStorage.clear())

describe('room picture view', () => {
  it.each([
    [null, 'float'], ['invalid', 'float'], ['float', 'float'], ['docked', 'docked'], ['theater', 'docked'],
  ])('restores %s as %s', (stored, layout) => {
    if (stored !== null) localStorage.setItem(VIDEO_LAYOUT_STORAGE_KEY, stored)
    localStorage.setItem(VIDEO_FLOAT_CORNER_STORAGE_KEY, 'invalid')
    const view = useVideoViewStore()
    expect(view.layout).toBe(layout)
    expect(view.floatCorner).toBe('bottom-right')
  })

  it('persists the two preferences independently of collapsed state', async () => {
    const view = useVideoViewStore()
    view.setLayout('docked')
    view.setFloatCorner(nearestFloatCorner(50, 50, 1440, 900))
    view.collapsed = true
    await nextTick()

    const restored = useVideoViewStore(createPinia())
    expect(restored.layout).toBe('docked')
    expect(restored.floatCorner).toBe('top-left')
    expect(restored.collapsed).toBe(false)
  })

  it('resets collapse when the last picture unmounts', () => {
    const view = useVideoViewStore()
    view.setLayout('docked')
    view.pictureMounted()
    view.pictureMounted()
    expect(view.isDocked).toBe(true)
    view.collapsed = true
    expect(view.isDocked).toBe(false)
    view.pictureUnmounted()
    expect(view.collapsed).toBe(true)
    view.pictureUnmounted()
    expect(view.pictureActive).toBe(false)
    expect(view.collapsed).toBe(false)
    view.pictureMounted()
    expect(view.isDocked).toBe(true)
  })

  it('selects the newest active slot for each view and falls back when it closes', () => {
    const view = useVideoViewStore()
    const first = document.createElement('div')
    const second = document.createElement('div')
    const desktop = document.createElement('div')
    view.registerSlot({ name: 'mobile-now', el: first, active: true })
    view.registerSlot({ name: 'mobile-now', el: second, active: false })
    view.registerSlot({ name: 'stage', el: desktop, active: true })
    expect(view.activeSlot('mobile-now')?.el).toBe(first)
    view.updateSlot(second, true)
    expect(view.activeSlot('mobile-now')?.el).toBe(second)
    view.unregisterSlot(second)
    view.updateSlot(first, false)
    expect(view.activeSlot('mobile-now')).toBeUndefined()
    expect(view.activeSlot('stage')?.el).toBe(desktop)
  })
})

it('places a single stage at the first replaced column and preserves playback columns', () => {
  const columns: LayoutColumn[] = [
    { id: 'queue', order: 0, widthPercent: 20, modules: ['queue-playlists'] },
    { id: 'now', order: 1, widthPercent: 25, modules: ['nowplaying'] },
    { id: 'lyrics', order: 2, widthPercent: 31, modules: ['lyrics'] },
    { id: 'now2', order: 3, widthPercent: 24, modules: ['nowplaying'] },
  ]
  const original = structuredClone(columns)
  expect(dockedColumns(columns)).toEqual([{ stage: true, widthPercent: 51 }, columns[1], columns[3]])
  expect(columns).toEqual(original)
})
