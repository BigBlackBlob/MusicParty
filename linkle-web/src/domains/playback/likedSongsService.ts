import type { Music } from '../../contracts/generated/models'
import { personalPlaylistsApi, type LikedSongTrack } from '../../api/personalPlaylists'
import { queryKeys } from '../queryKeys'
import { queryClient } from '../../app/providers'
import type { QueryKey } from '@tanstack/vue-query'

/**
 * The personal liked-songs list is a server resource: the room like control and
 * the personal playlist write land in the same SQLite transaction, and this
 * list is the read side of that resource.
 *
 * Vue Query owns the cached copy. `likedSongsStore` keeps only the optimistic
 * state that has to survive a cross-channel round trip, which is the one thing
 * Vue Query cannot express on its own.
 */
export const likedSongsKey = (publicId: string): QueryKey => queryKeys.playlists.likedSongs(publicId)

export function likedSongsQueryOptions(publicId: string) {
  return {
    queryKey: likedSongsKey(publicId),
    queryFn: () => personalPlaylistsApi.likedSongs(),
  }
}

/** songKey is the identity of a track across platforms. */
export const songKey = (music: Pick<Music, 'platform' | 'id'>): string => `${music.platform}:${music.id}`

/**
 * commitLikedSong writes a confirmed change into the cached list.
 *
 * The server has already accepted the write by the time this runs, so the
 * cache may be patched directly. That keeps the confirmed track on screen
 * while the follow-up refetch is still in flight, instead of letting it
 * disappear for a frame.
 */
export function commitLikedSong(publicId: string, music: Music, liked: boolean, existing?: LikedSongTrack): void {
  const key = likedSongsKey(publicId)
  const previous = queryClient.getQueryData<LikedSongTrack[]>(key) ?? []
  const track: LikedSongTrack = existing ?? {
    id: songKey(music),
    playlistId: '',
    music,
    createdAt: Date.now(),
    sortOrder: 0,
  }
  const remaining = previous.filter(item => songKey(item.music) !== songKey(music))
  queryClient.setQueryData<LikedSongTrack[]>(key, liked ? [track, ...remaining] : remaining)
}

/**
 * commitLikedSongNotes writes a note onto a cached track.
 *
 * The cached list is a Vue Query cache, so it is patched through
 * `setQueryData` rather than by mutating the object in place, matching how
 * `playlistService` handles playlist descriptions.
 */
export function commitLikedSongNotes(publicId: string, songKeyValue: string, notes: string): void {
  const key = likedSongsKey(publicId)
  const previous = queryClient.getQueryData<LikedSongTrack[]>(key)
  if (!previous) return
  queryClient.setQueryData<LikedSongTrack[]>(key, previous.map(item => {
    if (songKey(item.music) !== songKeyValue) return item
    if (notes) return { ...item, notes }
    const { notes: _dropped, ...rest } = item
    return rest
  }))
}

/** refetchLikedSongs re-reads the authoritative list from the server. */
export async function refetchLikedSongs(publicId: string): Promise<void> {
  if (!publicId) return
  await queryClient.invalidateQueries({ queryKey: likedSongsKey(publicId) })
}
