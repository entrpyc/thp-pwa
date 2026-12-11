import { describe, expect, it } from 'vitest';
import { PLAY_REJECTION_REASONS, PRESS_ROUTES } from '@thp/shared';
import { isGrantExpired, playRejectionReason, pressRoute } from '@/client/playback/press';
import { GRANT_RENEWAL_MARGIN_MS } from '@/client/playback/renewal';

/**
 * **Which way a press for sound goes** ([3.2.6](docs/project/prd.md)). The Apple Watch ticket: a
 * press that went through a renewal first called `play()` after a fetch and a `load()`, outside the
 * command, in a hidden page. What WebKit does with that can only be seen on a phone; which presses
 * take that path at all is a function, and this is its table.
 */

const NOW = Date.parse('2026-12-11T12:00:00.000Z');
const at = (offsetMs: number) => new Date(NOW + offsetMs).toISOString();
const press = { hasSource: true, renewing: false, failed: false, now: NOW };

describe('the route a press for sound takes', () => {
  it('plays at once on a fresh grant', () => {
    expect(pressRoute({ ...press, expiresAt: at(40 * 60_000) })).toBe('play');
  });

  it('plays at once on a grant inside the renewal margin, which still serves — the ticker renews it mid-listen', () => {
    expect(pressRoute({ ...press, expiresAt: at(GRANT_RENEWAL_MARGIN_MS - 1) })).toBe('play');
    expect(pressRoute({ ...press, expiresAt: at(1_000) })).toBe('play');
  });

  it('renews first only when the source cannot play: a grant past expiry, or a failed element', () => {
    expect(pressRoute({ ...press, expiresAt: at(0) })).toBe('renew');
    expect(pressRoute({ ...press, expiresAt: at(-60_000) })).toBe('renew');
    expect(pressRoute({ ...press, expiresAt: 'not a date' })).toBe('renew');
    expect(pressRoute({ ...press, failed: true, expiresAt: at(40 * 60_000) })).toBe('renew');
  });

  it('plays a download at once: it has no grant to expire', () => {
    expect(pressRoute({ ...press, expiresAt: null })).toBe('play');
  });

  it('arms the press when there is no source yet, or a renewal is already on its way', () => {
    expect(pressRoute({ ...press, hasSource: false, expiresAt: null })).toBe('arm');
    expect(pressRoute({ ...press, renewing: true, expiresAt: at(-60_000) })).toBe('arm');
  });

  it('has only routes the analytics vocabulary can name', () => {
    expect(PRESS_ROUTES).toEqual(expect.arrayContaining(['play', 'arm', 'renew']));
  });
});

describe('a grant past its expiry', () => {
  it('is past at the instant of expiry and after, not before', () => {
    expect(isGrantExpired(at(1), NOW)).toBe(false);
    expect(isGrantExpired(at(0), NOW)).toBe(true);
    expect(isGrantExpired(at(-1), NOW)).toBe(true);
  });
});

describe('the reason a play() was refused', () => {
  it('reads the DOMException names a media element rejects with', () => {
    expect(playRejectionReason(new DOMException('x', 'NotAllowedError'))).toBe('not_allowed');
    expect(playRejectionReason(new DOMException('x', 'AbortError'))).toBe('abort');
    expect(playRejectionReason(new DOMException('x', 'NotSupportedError'))).toBe('not_supported');
  });

  it('calls anything else other, never the error`s own words', () => {
    expect(playRejectionReason(new Error('boom'))).toBe('other');
    expect(playRejectionReason('NotAllowedError')).toBe('other');
    expect(playRejectionReason(null)).toBe('other');
    expect(playRejectionReason(undefined)).toBe('other');
  });

  it('answers only words the analytics vocabulary allows', () => {
    for (const reason of ['not_allowed', 'abort', 'not_supported', 'other'] as const) {
      expect(PLAY_REJECTION_REASONS).toContain(reason);
    }
  });
});
