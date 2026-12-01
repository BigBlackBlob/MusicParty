import { describe, expect, it } from 'vitest'
import { platformSupportsVideo } from './streamPreference'

describe('platform video capability', () => {
  it('offers the video toggle for YouTube', () => {
    expect(platformSupportsVideo('youtube')).toBe(true)
  })

  it('offers the video toggle for Bilibili', () => {
    expect(platformSupportsVideo('bilibili')).toBe(true)
  })

  it('keeps the toggle hidden for audio-only platforms', () => {
    expect(platformSupportsVideo('netease')).toBe(false)
    expect(platformSupportsVideo('soundcloud')).toBe(false)
    expect(platformSupportsVideo('qq')).toBe(false)
    expect(platformSupportsVideo('local')).toBe(false)
  })

  it('treats a missing platform as audio-only', () => {
    expect(platformSupportsVideo(undefined)).toBe(false)
    expect(platformSupportsVideo(null)).toBe(false)
    expect(platformSupportsVideo('')).toBe(false)
  })
})
