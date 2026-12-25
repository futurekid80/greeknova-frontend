// Dec 25 2026: how Pulse tries again after a load fails (a dropped connection, not a wrong answer).
// The old behaviour was one silent retry after 6 s, or a "Couldn't load" message until the 3-minute refresh.
export const RECONNECT_GIVE_UP_MS = 60_000
const DELAYS = [3000, 4000, 6000, 9000, 13000, 18000]  // gets slower, so a struggling server is not hammered
const EMPTY_DELAYS = [6000, 12000, 18000]               // the server answered but has no data yet: three quiet tries, as before

/** Wait before the next try, or null when it is time to stop and show the error with a Retry button.
 *  jitter (0..1) spreads members out so that everyone does not come back in the same second. */
export function reconnectDelay(attempt: number, sinceFirstFailureMs: number, empty = false, jitter = Math.random()): number | null {
  if (empty) return attempt < EMPTY_DELAYS.length ? EMPTY_DELAYS[attempt] + Math.round(jitter * 1000) : null
  const wait = DELAYS[Math.min(attempt, DELAYS.length - 1)] + Math.round(jitter * 1000)
  return sinceFirstFailureMs + wait > RECONNECT_GIVE_UP_MS ? null : wait
}
