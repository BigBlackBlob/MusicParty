import { defineStore } from 'pinia'
import { computed, reactive, ref } from 'vue'
import { useQuery } from '@tanstack/vue-query'
import type { Music } from '../../contracts/generated/models'
import { personalPlaylistsApi, type LikedSongTrack } from '../../api/personalPlaylists'
import { queryClient } from '../../app/providers'
import {
  commitLikedSong,
  commitLikedSongNotes,
  likedSongsKey,
  likedSongsQueryOptions,
  refetchLikedSongs,
  songKey,
} from './likedSongsService'

export interface LikedSong extends Music {
  key: string
  trackId: string
  playlistId: string
  notes?: string | null
  likedAt: number
}

const fromTrack = (track: LikedSongTrack): LikedSong => ({
  ...track.music,
  key: songKey(track.music),
  trackId: track.id,
  playlistId: track.playlistId,
  notes: track.notes ?? null,
  likedAt: track.createdAt,
})

function removeLegacyCache(): void {
  try {
    const prefix = 'mp_liked_songs'
    for (let index = localStorage.length - 1; index >= 0; index--) {
      const key = localStorage.key(index)
      if (key === prefix || key?.startsWith(`${prefix}:`)) localStorage.removeItem(key)
    }
  } catch {
    // Storage can be unavailable. Liked songs still load through the server.
  }
}

interface PendingChange {
  track: LikedSongTrack
  liked: boolean
  token: symbol
}

/**
 * The liked-songs list itself is a server resource and lives in Vue Query.
 *
 * What stays in Pinia is the optimistic state of a like that crosses two
 * channels. A room like travels over the WebSocket and commits the shared
 * markers and this personal list in one server transaction, so the client
 * cannot know whether it landed until the acknowledgement arrives. That
 * in-flight state has to be readable by the command store and by the liked
 * list at the same time, which is what a shared reactive map is for.
 *
 * The overlay is deliberately not written into the Vue Query cache: the cache
 * stays a mirror of the server, so a failed write is undone by dropping the
 * overlay entry rather than by patching cached data back.
 */
export const useLikedSongsStore = defineStore('liked-songs', () => {
  const accountId = ref('')
  const pending = reactive(new Map<string, PendingChange>())
  let cleaned = false
  let generation = 0

  // The server resource. Vue Query owns the cached copy; the store only
  // subscribes to it.
  const likedQuery = useQuery(computed(() => ({
    ...likedSongsQueryOptions(accountId.value),
    enabled: Boolean(accountId.value),
  })), queryClient)

  const serverTracks = computed<LikedSongTrack[]>(() => likedQuery.data.value ?? [])

  const likedSongs = computed(() => {
    const changes = [...pending.values()].filter(change => change.liked).reverse().map(change => change.track)
    const committed = serverTracks.value.filter(track => !pending.has(songKey(track.music)))
    return [...changes, ...committed].map(fromTrack)
  })

  function reset(): void {
    accountId.value = ''
    generation++
    pending.clear()
  }

  /**
   * Points the store at an account and lets Vue Query load the list. The
   * caller decides when this happens; the store does not poll or subscribe on
   * its own.
   */
  async function syncFromServer(nextAccountId: string, isGuest: boolean): Promise<void> {
    if (!cleaned) {
      removeLegacyCache()
      cleaned = true
    }
    if (isGuest || !nextAccountId) {
      reset()
      return
    }
    if (nextAccountId !== accountId.value) {
      accountId.value = nextAccountId
      generation++
      pending.clear()
    }
    await queryClient.fetchQuery(likedSongsQueryOptions(nextAccountId))
  }

  function isLiked(music: Music | null | undefined): boolean {
    return Boolean(music && likedSongs.value.some(song => song.key === songKey(music)))
  }

  /**
   * Stages a like that is about to travel over the room channel. The returned
   * settle function commits or rolls back the optimistic state once the server
   * answers.
   */
  function stageLike(music: Music, liked: boolean): ((accepted: boolean) => void) | undefined {
    const key = songKey(music)
    if (!accountId.value || pending.has(key)) return
    const track = serverTracks.value.find(item => songKey(item.music) === key) ?? {
      id: key, playlistId: '', music, createdAt: Date.now(), sortOrder: 0,
    }
    const started = generation
    const token = Symbol(key)
    pending.set(key, { track, liked, token })
    return accepted => {
      if (started !== generation || pending.get(key)?.token !== token) return
      pending.delete(key)
      if (!accepted) return
      // The room transaction already wrote the personal list, so the change is
      // committed to the cache and then re-read from the server.
      commitLikedSong(accountId.value, music, liked, track)
      void refetchLikedSongs(accountId.value).catch(() => undefined)
    }
  }

  async function toggle(music: Music): Promise<'liked' | 'unliked' | undefined> {
    // Guests have no personal list to write to, and a second write for a
    // track that is already in flight would race the first one.
    if (!accountId.value) return
    const key = songKey(music)
    if (pending.has(key)) return
    const liked = !isLiked(music)
    const started = generation
    const token = Symbol(key)
    const track = serverTracks.value.find(item => songKey(item.music) === key) ?? {
      id: key, playlistId: '', music, createdAt: Date.now(), sortOrder: 0,
    }
    pending.set(key, { track, liked, token })
    try {
      if (liked) await personalPlaylistsApi.likeSong(music)
      else await personalPlaylistsApi.unlikeSong(music.platform, music.id)
    } catch (error) {
      if (started === generation && pending.get(key)?.token === token) pending.delete(key)
      throw error
    }
    if (started === generation && pending.get(key)?.token === token) {
      pending.delete(key)
      commitLikedSong(accountId.value, music, liked, track)
    }
    await refetchLikedSongs(accountId.value)
    return liked ? 'liked' : 'unliked'
  }

  async function removeAndSync(key: string): Promise<void> {
    const song = likedSongs.value.find(song => song.key === key)
    if (song) await toggle(song)
  }

  async function updateTrackNotes(key: string, notes: string): Promise<void> {
    const trimmed = notes.trim()
    const track = serverTracks.value.find(item => songKey(item.music) === key)
    if (!track) return
    const previous = track.notes
    if ((previous ?? "") === trimmed) return
    commitLikedSongNotes(accountId.value, key, trimmed)
    if (!track.playlistId || !track.id) return
    try {
      await personalPlaylistsApi.updateTrackNotes(track.playlistId, track.id, trimmed)
    } catch (error) {
      commitLikedSongNotes(accountId.value, key, previous ?? '')
      throw error
    }
    await refetchLikedSongs(accountId.value)
  }

  return { likedSongs, isLiked, syncFromServer, removeAndSync, toggle, stageLike, updateTrackNotes, reset, likedSongsKey }
})
