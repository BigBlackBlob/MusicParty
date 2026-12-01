/**
 * Whether a media error means the browser blocked playback until the user
 * interacts with the page.
 *
 * The native engine uses this to decide between "retry" and "ask the user to
 * tap", so the check has to accept anything the platform may throw: a real
 * `DOMException`, a plain object, or nothing at all.
 */
export function isUserGestureRequiredError(error: unknown): boolean {
  return (error as { name?: unknown } | null | undefined)?.name === 'NotAllowedError'
}
