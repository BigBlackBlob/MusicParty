import type { NowPlaying, QueueItem } from '../../contracts/generated/models'

/**
 * The playback events an engine reports to the server.
 *
 * Both the native audio engine and the YouTube iframe engine report through
 * the same vocabulary, so the vocabulary belongs here rather than in either
 * engine.
 */
export type PlaybackEventType =
  | 'playback.started'
  | 'playback.stalled'
  | 'playback.ended'
  | 'playback.error'

export type PlaybackErrorCode = 'stream-trial-only' | 'stream-unavailable' | 'retries-exhausted'

export interface PlaybackEventPayload {
  playEpoch: number
  queueId: string
  positionMs?: number
  clientTime?: number
  durationMs?: number
  code?: PlaybackErrorCode
}

/**
 * The host surface an engine needs in order to drive room playback.
 *
 * An engine never touches the domain stores directly. It reads the
 * authoritative state through the host and reports progress back through it.
 * That is what lets the native engine and the YouTube engine share one type
 * boundary instead of each inventing its own view of the room.
 *
 * This is the companion to `utils/audioEngine.ts`, which answers a different
 * question: that module picks *which* engine renders a track, this one
 * describes *how* an engine talks to the room.
 */
export interface PlaybackEngineHost {
  /** The track the room is currently playing, or null when idle. */
  readonly nowPlaying: NowPlaying | null
  /** The room queue, used to preload the standby track. */
  readonly queue: QueueItem[]
  /**
   * Whether the queue snapshot and the playback queue version agree.
   *
   * The standby element must only adopt a new source once the queue has
   * settled, otherwise a removal patch that arrives before the matching
   * player.state would erase the buffered source.
   */
  readonly isQueueSettled: boolean
  /** Whether room playback is paused. */
  readonly isPaused: boolean
  /** Whether the engine is currently showing a buffering state. */
  isBuffering: boolean
  /** Whether the engine has reached a terminal failure. */
  isErrorState: boolean
  /** Whether the engine is previewing a seek target. */
  readonly isSeekingPreview: boolean
  /** Set by the engine to force a hard seek on the next synchronisation tick. */
  forceNextSyncSeek: boolean
  /** Milliseconds of media buffered ahead of the play head. */
  bufferedMs: number
  /** Publishes the engine's play head to the room. */
  setPlaybackPosition(positionMs: number): void
  /** The room clock position in milliseconds. */
  getCurrentProgress(): number
  /** The server clock in milliseconds, rounded to a Go integer. */
  serverNow(): number
  /** Toggles room playback. */
  togglePause(): boolean
  /** Skips to the next track. */
  playNext(): boolean
  /** Skips to the previous track. */
  playPrevious(): boolean
  /** Asks the realtime layer to reconnect if it looks stale. */
  tryReconnect(): void
  /** Asks the realtime layer for a fresh snapshot. */
  requestSyncRefresh(reason?: string, force?: boolean): void
  /** Reports a playback event to the server. */
  reportPlayback(type: PlaybackEventType, payload: PlaybackEventPayload): void
}

/** The media element events the native engine reacts to. */
export type NativeAudioEventKind =
  | 'error'
  | 'waiting'
  | 'stalled'
  | 'suspend'
  | 'playing'
  | 'ended'
  | 'canplay'
  | 'emptied'
