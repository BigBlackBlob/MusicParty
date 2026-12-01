import { describe, expect, it } from 'vitest'
import { resolvePlaybackEngine, resolvePlaybackEngines, shouldUseYouTubeEmbed } from './audioEngine'

describe('YouTube playback engine selection', () => {
  it('uses native audio for a host-stream track until its load fails', () => {
    expect(shouldUseYouTubeEmbed({ platform: 'youtube', playerType: 'audio', playbackKey: 'q:1:id', fallbackKey: '' })).toBe(false)
  })

  it('falls back to the iframe only for the matching playback instance', () => {
    expect(shouldUseYouTubeEmbed({ platform: 'youtube', playerType: 'audio', playbackKey: 'q:1:id', fallbackKey: 'q:1:id' })).toBe(true)
    expect(shouldUseYouTubeEmbed({ platform: 'youtube', playerType: 'audio', playbackKey: 'q:2:id', fallbackKey: 'q:1:id' })).toBe(false)
  })

  it('keeps existing platform embeds and leaves other tracks native', () => {
    expect(shouldUseYouTubeEmbed({ platform: 'youtube', playerType: 'youtube-embed', playbackKey: 'q:1:id', fallbackKey: '' })).toBe(true)
    expect(shouldUseYouTubeEmbed({ platform: 'youtube', playerType: 'video-embed', playbackKey: 'q:1:id', fallbackKey: '' })).toBe(true)
    expect(shouldUseYouTubeEmbed({ platform: 'netease', playerType: 'audio', playbackKey: 'q:1:id', fallbackKey: '' })).toBe(false)
  })
})

describe('playback engine resolution', () => {
  const base = { platform: 'youtube', playbackKey: 'q:1:id', fallbackKey: '' }

  it('routes a video intent to the visible video embed engine', () => {
    expect(resolvePlaybackEngine({ ...base, playerType: 'video-embed' })).toBe('video-embed')
  })

  it('routes a direct video link to the native video engine', () => {
    expect(resolvePlaybackEngine({ ...base, playerType: 'native-video' })).toBe('native-video')
  })

  it('keeps the audio-only YouTube channel hidden', () => {
    expect(resolvePlaybackEngine({ ...base, playerType: 'youtube-embed' })).toBe('youtube-embed')
  })

  it('routes the SoundCloud widget to its own engine', () => {
    expect(resolvePlaybackEngine({ ...base, platform: 'soundcloud', playerType: 'soundcloud-widget' })).toBe('soundcloud-widget')
  })

  it('falls back to the native audio engine for an unknown player type', () => {
    expect(resolvePlaybackEngine({ ...base, playerType: 'mkv-video' })).toBe('native-audio')
    expect(resolvePlaybackEngine({ ...base, playerType: undefined })).toBe('native-audio')
  })

  it('uses the iframe fallback for a YouTube track whose native stream failed', () => {
    expect(resolvePlaybackEngine({ ...base, playerType: 'audio', fallbackKey: 'q:1:id' })).toBe('youtube-embed')
    expect(resolvePlaybackEngine({ ...base, playerType: 'audio', fallbackKey: 'q:2:id' })).toBe('native-audio')
  })
})

describe('playback engine mounting', () => {
  const base = { platform: 'youtube', playbackKey: 'q:1:id', fallbackKey: '' }

  it('mounts the audio engine alongside the native video engine', () => {
    // A Bilibili DASH track carries the picture only, so the sound needs the
    // native audio engine while the picture plays in the video element.
    expect(resolvePlaybackEngines({ ...base, playerType: 'native-video', hasSeparateVideoTrack: true }))
      .toEqual(['native-audio', 'native-video'])
  })

  it('mounts a single engine for every other source', () => {
    expect(resolvePlaybackEngines({ ...base, playerType: 'native-audio' })).toEqual(['native-audio'])
    expect(resolvePlaybackEngines({ ...base, playerType: 'video-embed' })).toEqual(['video-embed'])
    expect(resolvePlaybackEngines({ ...base, playerType: 'youtube-embed' })).toEqual(['youtube-embed'])
    expect(resolvePlaybackEngines({ ...base, platform: 'soundcloud', playerType: 'soundcloud-widget' })).toEqual(['soundcloud-widget'])
  })

  it('mounts the video engine alone for a direct video link', () => {
    // A direct video link carries its own sound, so it needs no audio engine.
    expect(resolvePlaybackEngines({ ...base, playerType: 'native-video' })).toEqual(['native-video'])
  })
})
