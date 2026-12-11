/**
 * **Which way a press for sound goes** ([3.2.6](docs/project/prd.md)).
 *
 * The ticket: in the iOS shell a member paused a teaching from the Apple Watch's Now Playing and
 * could not resume it from the watch. Before this module, a press arriving on a grant within the
 * renewal margin (`GRANT_RENEWAL_MARGIN_MS`, five minutes) went through a renewal first: a fetch,
 * a `load()`, and `play()` only once `loadedmetadata` fired. In a hidden page that last `play()`
 * comes outside the command that asked for it, which is the case WebKit's
 * `RequireUserGestureToStartAudiblePlaybackWhenHidden` and `RequirePageVisibilityToPlayAudio`
 * restrictions exist to refuse. The refusal was swallowed, so the watch press did nothing anyone
 * could see.
 *
 * So the press now **plays at once whenever the source it has can still serve it**: a grant that is
 * close to expiry but not yet past it still answers range requests for minutes. Once sound is
 * playing the transport is no longer at rest, and the renewal ticker swaps the grant mid-listen
 * within one tick (`shouldRenewPreemptively`), which is the ordinary path for every long teaching.
 * Only a source that **cannot** play goes through a renewal first: one that has failed, or a grant
 * already past its expiry. That path is unavoidable from the web, because there is no URL to play
 * until the fetch answers, and the diagnostics report whether WebKit refuses it.
 *
 * Pure, for the reason `stall.ts`, `renewal.ts` and `cadence.ts` are: the player reads the element
 * and the grant and acts; what to do with the readings is decided here.
 */

export interface PressInput {
  /** Whether the element has a source at all (`src` not empty). */
  readonly hasSource: boolean;
  /** Whether a renewal is already in flight. */
  readonly renewing: boolean;
  /** Whether the element's source has failed (`element.error` set). */
  readonly failed: boolean;
  /** The live grant's `expiresAt`, or `null` when playing a download, which has no grant. */
  readonly expiresAt: string | null;
  /** Now, in epoch milliseconds. Passed in, never read here. */
  readonly now: number;
}

/**
 * - `arm` — no source yet, or a renewal is on its way: `loadedmetadata` plays when it lands.
 * - `renew` — the source cannot play: swap it first, and play on the other side.
 * - `play` — play now, inside the press.
 */
export type PressRoute = 'arm' | 'play' | 'renew';

/**
 * Whether a grant is past its expiry, not merely close to it. An `expiresAt` that cannot be read
 * counts as past, for the reason `shouldRenewGrant` gives: a grant we cannot date is one we cannot
 * trust.
 */
export function isGrantExpired(expiresAt: string, now: number): boolean {
  const expiry = Date.parse(expiresAt);
  if (Number.isNaN(expiry)) return true;
  return expiry <= now;
}

export function pressRoute({ hasSource, renewing, failed, expiresAt, now }: PressInput): PressRoute {
  if (!hasSource || renewing) return 'arm';
  if (failed) return 'renew';
  if (expiresAt !== null && isGrantExpired(expiresAt, now)) return 'renew';
  return 'play';
}

/** Why `element.play()` refused, as a word the analytics vocabulary allows. */
export type PlayRejectionReason = 'not_allowed' | 'abort' | 'not_supported' | 'other';

/**
 * The reason for a `play()` rejection, read from the error's `name`.
 *
 * - `not_allowed` — the platform refused: no user gesture, or the page is hidden.
 * - `abort` — a `pause()` or a new source arrived before playback began (the sound check's replay
 *   and a renewal's `load()` both do this, so this one is expected and not a fault on its own).
 * - `not_supported` — the source cannot be played at all: a dead grant, a format the device refuses.
 */
export function playRejectionReason(caught: unknown): PlayRejectionReason {
  const name =
    typeof caught === 'object' && caught !== null && 'name' in caught ? (caught as { name: unknown }).name : null;
  if (name === 'NotAllowedError') return 'not_allowed';
  if (name === 'AbortError') return 'abort';
  if (name === 'NotSupportedError') return 'not_supported';
  return 'other';
}
