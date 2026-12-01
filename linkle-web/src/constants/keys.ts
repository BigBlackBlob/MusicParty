/**
 * The localStorage keys the frontend persists under.
 *
 * These are deliberately plain strings rather than an enum: they are part of
 * the contract with what the browser already has on disk, so renaming one
 * would silently reset a user's stored preference.
 */
export const STORAGE_KEYS = {
  USERNAME: 'mp_username',
  BINDINGS: 'mp_bindings',
  ROOM_ID: 'mp_room_id',
  VOLUME: 'mp_volume',
  PLATFORM_VOLUME_OFFSETS: 'mp_platform_volume_offsets',
  LYRIC_TRANSLATION: 'mp_lyric_translation',
  LYRIC_ROMANIZATION: 'mp_lyric_romanization',
  PREFERRED_STREAM: 'mp_preferred_stream',
} as const

export type StorageKey = typeof STORAGE_KEYS[keyof typeof STORAGE_KEYS]
