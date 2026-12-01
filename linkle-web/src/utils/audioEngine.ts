/**
 * Playback engine resolution for the room runtime.
 *
 * The server resolves a `playerType` per track; the frontend only has to map
 * that contract value onto the component that can render it. Unknown values
 * fall back to the native audio engine so a new server-side engine never
 * leaves the room silent.
 */
export type PlaybackEngine =
  | 'youtube-embed'
  | 'video-embed'
  | 'native-video'
  | 'soundcloud-widget'
  | 'native-audio'

export interface PlaybackEngineInput {
  platform: string | undefined
  playerType: string | undefined
  playbackKey: string
  fallbackKey: string
  // A source that delivers the picture in its own field keeps its sound on a
  // separate track, so the audio engine has to stay mounted next to the
  // video engine.
  hasSeparateVideoTrack?: boolean
}

/**
 * The native YouTube audio stream failed to load, so this client retries the
 * same track through the YouTube IFrame engine.
 */
export function shouldUseYouTubeEmbed(input: PlaybackEngineInput) {
  return input.playerType === 'youtube-embed' || input.playerType === 'video-embed' || (
    input.platform === 'youtube' && input.fallbackKey !== '' && input.fallbackKey === input.playbackKey
  )
}

export function resolvePlaybackEngine(input: PlaybackEngineInput): PlaybackEngine {
  if (input.playerType === 'video-embed') return 'video-embed'
  if (input.playerType === 'native-video') return 'native-video'
  if (input.playerType === 'soundcloud-widget') return 'soundcloud-widget'
  if (input.playerType === 'youtube-embed') return 'youtube-embed'
  if (shouldUseYouTubeEmbed(input)) return 'youtube-embed'
  return 'native-audio'
}

/**
 * The engines that have to be mounted for a track.
 *
 * A split media source needs two of them at once: Bilibili delivers the
 * picture and the sound as separate tracks, so the video engine renders the
 * picture while the audio engine keeps playing the sound. A direct video
 * link carries its own sound and needs the video engine alone.
 */
export function resolvePlaybackEngines(input: PlaybackEngineInput): PlaybackEngine[] {
  const primary = resolvePlaybackEngine(input)
  if (primary === 'native-video' && input.hasSeparateVideoTrack) return ['native-audio', 'native-video']
  return [primary]
}
