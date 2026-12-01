import { describe, expect, it } from 'vitest'
import { isUserGestureRequiredError } from './audioPlayback'

describe('audio playback helpers', () => {
  it('detects iOS autoplay gesture failures', () => {
    expect(isUserGestureRequiredError(new DOMException('blocked', 'NotAllowedError'))).toBe(true)
    expect(isUserGestureRequiredError({ name: 'NotAllowedError' })).toBe(true)
    expect(isUserGestureRequiredError({ name: 'AbortError' })).toBe(false)
    expect(isUserGestureRequiredError(null)).toBe(false)
  })

  it('matches on the error name alone, not on the error prototype', () => {
    // Some platforms reject with a plain object rather than a DOMException.
    // The engine must still recognise the name in that case.
    expect(isUserGestureRequiredError({ name: 'NotAllowedError' })).toBe(true)
    expect(isUserGestureRequiredError(Object.assign(Object.create(null), { name: 'NotAllowedError' }))).toBe(true)
  })
})
