import { describe, expect, it } from 'vitest'
import { withNavidromeResourceToken, withPlaybackToken } from './audioUrl'

describe('audioUrl helpers', () => {
  it('keeps playback URLs free of browser-readable tokens', () => {
    expect(withPlaybackToken({ url: '/api/navidrome/stream/song' }))
      .toBe('/api/navidrome/stream/song')
    expect(withPlaybackToken({ url: '/api/subsonic/home/stream/song' }))
      .toBe('/api/subsonic/home/stream/song')
    expect(withPlaybackToken({ url: '/api/netease/stream/123' }))
      .toBe('/api/netease/stream/123')
    expect(withPlaybackToken({ url: '/api/bilibili/stream/BV1xx411c7mD' }))
      .toBe('/api/bilibili/stream/BV1xx411c7mD')
    expect(withPlaybackToken({ url: '/media/youtube-abc123.m4a' }))
      .toBe('/media/youtube-abc123.m4a')
  })

  it('treats a missing track as no URL', () => {
    expect(withPlaybackToken(null)).toBe('')
    expect(withPlaybackToken(undefined)).toBe('')
    expect(withPlaybackToken({ url: '' })).toBe('')
  })

  it('keeps resource URLs free of browser-readable tokens', () => {
    expect(withNavidromeResourceToken('/api/navidrome/cover/id'))
      .toBe('/api/navidrome/cover/id')
    expect(withNavidromeResourceToken('/api/subsonic/home/cover/id'))
      .toBe('/api/subsonic/home/cover/id')
    expect(withNavidromeResourceToken('https://example.test/cover.jpg'))
      .toBe('https://example.test/cover.jpg')
  })

  it('rejects a non-string resource URL', () => {
    expect(withNavidromeResourceToken('')).toBe('')
    expect(withNavidromeResourceToken(null)).toBe('')
    expect(withNavidromeResourceToken(undefined)).toBe('')
    expect(withNavidromeResourceToken(42)).toBe('')
  })
})
