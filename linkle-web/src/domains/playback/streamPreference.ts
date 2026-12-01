import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import { STORAGE_KEYS } from '../../constants/keys'

export type PreferredStream = 'audio' | 'video'

export const PREFERRED_STREAM_AUDIO: PreferredStream = 'audio'
export const PREFERRED_STREAM_VIDEO: PreferredStream = 'video'

// Only YouTube and Bilibili carry a real video rendition. Every other
// platform is audio-only, so asking for video there would be a promise the
// runtime cannot keep.
const VIDEO_CAPABLE_PLATFORMS = new Set(['youtube', 'bilibili'])

export function platformSupportsVideo(platform: string | undefined | null): boolean {
  return VIDEO_CAPABLE_PLATFORMS.has((platform ?? '').toLowerCase())
}

function readStoredPreference(): PreferredStream {
  const stored = localStorage.getItem(STORAGE_KEYS.PREFERRED_STREAM)
  return stored === PREFERRED_STREAM_VIDEO ? PREFERRED_STREAM_VIDEO : PREFERRED_STREAM_AUDIO
}

// The audio or video intent is a personal preference rather than a room
// setting: each listener decides how the shared queue should reach them.
export const useStreamPreferenceStore = defineStore('stream-preference', () => {
  const preferredStream = ref<PreferredStream>(readStoredPreference())

  const prefersVideo = () => preferredStream.value === PREFERRED_STREAM_VIDEO

  function setPreferredStream(value: PreferredStream): void {
    preferredStream.value = value === PREFERRED_STREAM_VIDEO ? PREFERRED_STREAM_VIDEO : PREFERRED_STREAM_AUDIO
  }

  function togglePreferredStream(): void {
    preferredStream.value = preferredStream.value === PREFERRED_STREAM_VIDEO
      ? PREFERRED_STREAM_AUDIO
      : PREFERRED_STREAM_VIDEO
  }

  // Resolves the intent to send with an enqueue. Platforms without a video
  // rendition send nothing so the server keeps its legacy behaviour.
  function resolvePreferredStream(platform: string | undefined | null): PreferredStream | undefined {
    if (!platformSupportsVideo(platform)) return undefined
    return preferredStream.value
  }

  watch(preferredStream, (value) => {
    try {
      localStorage.setItem(STORAGE_KEYS.PREFERRED_STREAM, value)
    } catch {
      // The preference stays active for this session if storage is unavailable.
    }
  })

  return {
    preferredStream,
    prefersVideo,
    setPreferredStream,
    togglePreferredStream,
    resolvePreferredStream,
  }
})
