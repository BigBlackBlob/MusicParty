import type { PlayableMusic } from '../contracts/generated/models'

/**
 * The media URL the player should load.
 *
 * The backend signs media URLs server-side and hands the client a ready URL,
 * so there is nothing to append on the client.
 */
export function withPlaybackToken(music: Pick<PlayableMusic, 'url'> | null | undefined): string {
  return music?.url || ''
}

/**
 * The resource URL for a Navidrome/Subsonic asset.
 *
 * These are proxied through the backend, so the client uses them as-is.
 */
export function withNavidromeResourceToken(url: unknown): string {
  if (!url || typeof url !== 'string') return ''
  return url
}
