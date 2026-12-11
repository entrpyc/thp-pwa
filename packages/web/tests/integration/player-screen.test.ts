import { afterAll, beforeAll, describe, expect, it, inject } from 'vitest';
import { chromium, type Browser, type Page, type Request } from 'playwright';
import {
  API_PREFIX,
  DASHBOARD_PAGE_PATH,
  MEMBER_SERIES_PAGE_PATH,
  ROLE,
  nextPlaybackSpeed,
  recordingNotesPath,
  recordingPagePath,
  recordingPlaybackPath,
  type PlaybackGrantPayload,
} from '@thp/shared';
import {
  createDatabase,
  insertRecording,
  insertSeries,
  setRecordingPublication,
  setRecordingSeries,
  setSeriesArtwork,
  type DatabaseHandle,
} from '@thp/db';
import { closeTestDatabase, createAccount, type TestAccount } from '../support/accounts';
import { uploadTestAudio } from '../support/audio';

/**
 * **Playback, driven in a real browser against the real object store** (Story 4 Ticket 02).
 *
 * Nothing here is simulated, and that is the whole design of the suite. A stub would answer every
 * one of these assertions however it was written: whether the element leaves the paused state,
 * whether `currentTime` advances, whether a seek to an unbuffered position produces a **range
 * request to the store rather than to the API**, and whether a dead grant is replaced without the
 * member losing their place. Each is a property of a media element talking to an S3-compatible
 * store, so both have to be real.
 *
 * The audio is a synthesised WAV uploaded through the same presigned `PUT` the admin screen uses —
 * see `tests/support/audio.ts` for why it is generated rather than committed.
 */

const baseUrl = inject('apiBaseUrl');
const databaseUrl = inject('databaseUrl');
const settings = inject('mediaSettings');

const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
const STORE_ORIGIN = settings.MEDIA_ENDPOINT.replace(/\/+$/, '');

/** Two minutes, so a seek to 100 s is genuinely past anything the browser has buffered. */
const TEACHING_SECONDS = 120;

let browser: Browser;
let handle: DatabaseHandle;
let member: TestAccount;
let recordingId: string;
let secondId: string;

const TITLE = `Player teaching ${RUN}`;
const SECOND_TITLE = `Player second ${RUN}`;

/** A teaching in a covered series, for the transport's tile (scope plan 2.4). */
let coveredId: string;
let coveredSeriesTitle: string;
const COVERED_TITLE = `Player covered ${RUN}`;

/**
 * **A teaching of its own for the grant-recovery block.**
 *
 * Every other block here shares `recordingId`, which is fine because none of them cares where the
 * teaching resumes. That one does: it seeks to a known second, notes the position, kills the URL and
 * asserts the player came back to the *same* second — so what it must not inherit is a stored
 * position from the scrubbing block above, which leaves `recordingId` at 100 s.
 *
 * `openTeaching` now waits for that restore rather than racing it, so this is belt as well as
 * braces. It is worth having anyway: it makes the block's starting second its own rather than a
 * consequence of what ran before it, and it keeps "exactly one grant so far" true by construction.
 */
let recoveryId: string;
const RECOVERY_TITLE = `Player recovery ${RUN}`;
const COVER_KEY = `artwork/${RUN}-transport.webp`;

/**
 * **And one for the lock-screen block**, for the recovery teaching's reason: those tests play
 * from seconds they chose, and one of them waits on the renewal ticker with the element paused —
 * where a stored position from another block would put the wait at the wrong second or, after
 * enough plays, past the end of a two-minute teaching.
 */
let lockScreenId: string;
const LOCK_SCREEN_TITLE = `Player lock screen ${RUN}`;

interface Snapshot {
  readonly currentTime: number;
  readonly paused: boolean;
  readonly rate: number;
  readonly duration: number;
  readonly src: string;
}

async function audioState(page: Page): Promise<Snapshot> {
  return page.evaluate(() => {
    const element = document.querySelector('audio');
    return {
      currentTime: element?.currentTime ?? -1,
      paused: element?.paused ?? true,
      rate: element?.playbackRate ?? -1,
      duration: Number.isFinite(element?.duration) ? (element?.duration ?? 0) : 0,
      src: element?.currentSrc ?? '',
    };
  });
}

async function publishedRecording(title: string): Promise<string> {
  const { key } = await uploadTestAudio(settings, TEACHING_SECONDS);
  const row = await insertRecording(
    { originalMediaKey: key, title, recordedAt: '2026-08-16' },
    handle,
  );
  await setRecordingPublication(row.id, new Date(), handle);
  return row.id;
}

interface OpenOptions {
  /** Install {@link MEDIA_SESSION_WATCH} before the app's first script runs. */
  readonly watchMediaSession?: boolean;
  /**
   * Runs on the fresh page before sign-in — which is where a `page.route` has to be installed to
   * catch the first grant, because the landing after sign-in can mint it before the recording
   * page is ever reached.
   */
  readonly prepare?: (page: Page) => Promise<void>;
}

/** Sign in through the real screen and open a teaching, waiting until the element has metadata. */
async function openTeaching(
  id: string,
  options: OpenOptions = {},
): Promise<{ page: Page; requests: Request[] }> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  if (options.watchMediaSession === true) await context.addInitScript(MEDIA_SESSION_WATCH);
  const page = await context.newPage();
  const requests: Request[] = [];
  page.on('request', (request) => requests.push(request));
  await options.prepare?.(page);

  await page.goto(`${baseUrl}/sign-in`, { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Email').fill(member.email);
  await page.getByLabel('Password').fill(member.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(`${baseUrl}${DASHBOARD_PAGE_PATH}`, { timeout: 30_000 });

  await page.goto(`${baseUrl}${recordingPagePath(id)}`, { waitUntil: 'domcontentloaded' });
  // The duration only arrives once the element has read the header off the store, so waiting for it
  // is waiting for a real network round trip to a real bucket.
  await expect
    .poll(async () => (await audioState(page)).duration, { timeout: 60_000 })
    .toBeGreaterThan(TEACHING_SECONDS - 5);

  /*
   * **And then wait for the player to have finished with it**, which is a different moment.
   *
   * `element.duration` is the browser's own property: it is readable the instant metadata lands,
   * which can be *before* the player's `loadedmetadata` handler has run. That handler is where the
   * member's stored position is applied — a seek deliberately deferred until metadata exists,
   * because seeking before it is silently clamped to zero. So a test that only waits for the
   * property can seek the element and then have the restore land on top of it a moment later, and
   * go on measuring a position it did not choose.
   *
   * The slider's `max` is the signal, because it comes from player state the same handler sets: it
   * can only be non-zero once that handler has run to completion, restore included.
   */
  await expect
    .poll(
      async () =>
        Number(
          (await page.getByRole('slider', { name: 'Position' }).getAttribute('max')) ?? '0',
        ),
      { timeout: 60_000 },
    )
    .toBeGreaterThan(0);
  return { page, requests };
}

/** Requests that carried a `Range` header, which is what a media element makes. */
function ranged(requests: readonly Request[]): Request[] {
  return requests.filter((request) => request.headers()['range'] !== undefined);
}

/**
 * **Standing where the platform stands** ([3.2.6](docs/project/prd.md)).
 *
 * Playwright has no headset button and no lock screen, and a browser gives a page no way to read
 * back the handlers it registered on its media session. So the watch is installed before the
 * app's first script runs: `setActionHandler` is wrapped to keep every handler it is handed, and
 * `setPositionState` to keep every state it is told. "The member pressed play on the lock
 * screen" is then a call to the handler registered for `play` — which is exactly what the
 * platform does with the button — and what is asserted afterwards is what the device would have
 * heard and shown, not that a method was called.
 *
 * Both wrappers call through, so the app runs against the real session underneath.
 */
const MEDIA_SESSION_WATCH = `
  (() => {
    const session = navigator.mediaSession;
    if (session === undefined) return;
    const handlers = {};
    const positions = [];
    const setActionHandler = session.setActionHandler.bind(session);
    session.setActionHandler = (action, handler) => {
      if (handler === null) delete handlers[action];
      else handlers[action] = handler;
      setActionHandler(action, handler);
    };
    const setPositionState = session.setPositionState.bind(session);
    session.setPositionState = (state) => {
      positions.push(state === undefined ? null : { ...state });
      setPositionState(state);
    };
    window.__mediaSession = { handlers, positions };
  })();
`;

/** What the watch keeps, as the page sees it. */
interface MediaSessionWatch {
  readonly handlers: Partial<Record<MediaSessionAction, MediaSessionActionHandler>>;
  readonly positions: readonly (MediaPositionState | null)[];
}

interface SessionSnapshot {
  /** The actions with a handler registered, sorted. Empty unless the page was opened with the watch. */
  readonly registered: readonly string[];
  readonly playbackState: string;
  readonly metadata: {
    readonly title: string;
    readonly artist: string;
    readonly artwork: readonly string[];
  } | null;
  /** The last position state declared, or `null` when none has been — or the last one cleared. */
  readonly position: MediaPositionState | null;
}

/** What the session has been told. Metadata and state are the session's own; the rest is the watch's. */
async function sessionState(page: Page): Promise<SessionSnapshot> {
  return page.evaluate((): SessionSnapshot => {
    const watch = (window as unknown as { __mediaSession?: MediaSessionWatch }).__mediaSession;
    const session = navigator.mediaSession;
    const metadata = session.metadata;
    return {
      registered: Object.keys(watch?.handlers ?? {}).sort(),
      playbackState: session.playbackState,
      metadata:
        metadata === null
          ? null
          : {
              title: metadata.title,
              artist: metadata.artist,
              artwork: metadata.artwork.map((one) => one.src),
            },
      position: watch?.positions.at(-1) ?? null,
    };
  });
}

/** What the platform does with a button: call the handler the page registered for it. */
async function pressFromLockScreen(
  page: Page,
  action: MediaSessionAction,
  details: Omit<MediaSessionActionDetails, 'action'> = {},
): Promise<void> {
  await page.evaluate(
    ({ action, details }) => {
      const watch = (window as unknown as { __mediaSession?: MediaSessionWatch }).__mediaSession;
      const handler = watch?.handlers[action];
      if (handler === undefined) throw new Error(`nothing is registered for ${action}`);
      handler({ action, ...details });
    },
    { action, details },
  );
}

beforeAll(async () => {
  browser = await chromium.launch();
  handle = createDatabase({ url: databaseUrl, max: 6 });
  member = await createAccount(databaseUrl, ROLE.member, 'player-member');

  recordingId = await publishedRecording(TITLE);
  secondId = await publishedRecording(SECOND_TITLE);

  // A third, in a series that has a cover — `recordingId` above is in no series at all, which is
  // what makes it 2.5.4's case without any extra seeding.
  coveredSeriesTitle = `Player series ${RUN}`;
  const series = await insertSeries({ title: coveredSeriesTitle, description: null }, handle);
  await setSeriesArtwork(series.id, COVER_KEY, handle);
  coveredId = await publishedRecording(COVERED_TITLE);
  await setRecordingSeries(coveredId, series.id, handle);

  recoveryId = await publishedRecording(RECOVERY_TITLE);
  lockScreenId = await publishedRecording(LOCK_SCREEN_TITLE);
}, 300_000);

afterAll(async () => {
  await browser?.close();
  await handle?.close();
  await closeTestDatabase();
});

// =================================================================================================

describe('a member presses play and hears the recording', () => {
  it('leaves the paused state and advances', async () => {
    const { page } = await openTeaching(recordingId);
    try {
      // Opening loads and does not play: a member who opened a teaching on a phone in company has
      // not asked for sound.
      expect((await audioState(page)).paused).toBe(true);

      await page.getByRole('button', { name: 'Play' }).first().click();

      await expect
        .poll(async () => (await audioState(page)).paused, { timeout: 30_000 })
        .toBe(false);
      const started = (await audioState(page)).currentTime;
      await expect
        .poll(async () => (await audioState(page)).currentTime, { timeout: 30_000 })
        .toBeGreaterThan(started + 0.5);
    } finally {
      await page.context().close();
    }
  }, 180_000);

  it('renders the transport the reference draws, and the title in its left slot', async () => {
    const { page } = await openTeaching(recordingId);
    try {
      const bar = page.getByRole('region', { name: 'Player' });
      await expect.poll(() => bar.count(), { timeout: 30_000 }).toBe(1);

      // `exact` because the speed pill's accessible name also contains the word "Playback".
      expect(await bar.getByRole('button', { name: 'Play', exact: true }).count()).toBe(1);
      expect(await bar.getByRole('button', { name: 'Back 10 seconds' }).count()).toBe(1);
      expect(await bar.getByRole('button', { name: 'Forward 10 seconds' }).count()).toBe(1);
      expect(await bar.getByRole('slider', { name: 'Position' }).count()).toBe(1);
      expect(await bar.textContent()).toContain(TITLE);

      // The `···` control. It shipped absent in Story 4 because every item behind it was deferred;
      // Story 5 gave it its first — captions — so it is on the bar from there.
      expect(await bar.getByRole('button', { name: 'More player controls' }).count()).toBe(1);
    } finally {
      await page.context().close();
    }
  }, 180_000);

  it('shows no transport at all before a teaching has been opened', async () => {
    const { page } = await openTeaching(recordingId);
    try {
      const fresh = await browser.newContext({ storageState: await page.context().storageState() });
      const landing = await fresh.newPage();
      await landing.goto(`${baseUrl}${DASHBOARD_PAGE_PATH}`, { waitUntil: 'domcontentloaded' });
      await expect
        .poll(() => landing.getByRole('link', { name: 'View all series' }).count(), {
          timeout: 30_000,
        })
        .toBe(1);
      // The landing before a first play is the reference's layout unchanged.
      expect(await landing.getByRole('region', { name: 'Player' }).count()).toBe(0);
      await fresh.close();
    } finally {
      await page.context().close();
    }
  }, 180_000);
});

describe('the speed control takes effect on the press', () => {
  it('sets 1.5x mid-playback and the element plays at it', async () => {
    const { page } = await openTeaching(recordingId);
    try {
      await page.getByRole('button', { name: 'Play', exact: true }).first().click();
      await expect
        .poll(async () => (await audioState(page)).paused, { timeout: 30_000 })
        .toBe(false);
      expect((await audioState(page)).rate).toBe(1);

      // One pill that cycles: 1x → 1.25x → 1.5x. Read off the element, because the pill saying
      // "1.5x" and the audio playing at 1.5x are two different claims.
      const pill = page.getByRole('button', { name: /Playback speed/ });
      await pill.click();
      await pill.click();

      await expect.poll(async () => (await audioState(page)).rate, { timeout: 30_000 }).toBe(1.5);
      // And it did not interrupt the listen to do it.
      expect((await audioState(page)).paused).toBe(false);
    } finally {
      await page.context().close();
    }
  }, 180_000);
});

describe('scrubbing, and where the bytes come from', () => {
  it('seeks to an unbuffered position and plays from there', async () => {
    const { page, requests } = await openTeaching(recordingId);
    try {
      const before = ranged(requests).length;

      // 100 s into a 120 s teaching, with `preload="metadata"` and nothing played yet — so this is
      // genuinely past anything the browser holds.
      await page.getByRole('slider', { name: 'Position' }).fill('100000');
      await page.getByRole('button', { name: 'Play' }).first().click();

      await expect
        .poll(async () => (await audioState(page)).currentTime, { timeout: 30_000 })
        .toBeGreaterThan(100);
      await expect
        .poll(async () => (await audioState(page)).paused, { timeout: 30_000 })
        .toBe(false);

      // Fetching that region meant asking the store for it.
      await expect.poll(() => ranged(requests).length, { timeout: 30_000 }).toBeGreaterThan(before);
    } finally {
      await page.context().close();
    }
  }, 180_000);

  it('asks the object store for the bytes and never the API', async () => {
    const { page, requests } = await openTeaching(recordingId);
    try {
      await page.getByRole('slider', { name: 'Position' }).fill('60000');
      await page.getByRole('button', { name: 'Play' }).first().click();
      await expect
        .poll(async () => (await audioState(page)).currentTime, { timeout: 30_000 })
        .toBeGreaterThan(60);

      // Every ranged request goes to the store. The API is in the authorisation path and never in
      // the audio path — which is what makes scrubbing work without a CDN.
      const rangedUrls = ranged(requests).map((request) => request.url());
      expect(rangedUrls.length).toBeGreaterThan(0);
      for (const url of rangedUrls) {
        expect(url.startsWith(STORE_ORIGIN), `${url} is not the object store`).toBe(true);
      }

      // And nothing on the API origin ever carried media: no range, and no request for the object.
      const toApi = requests.filter((request) => request.url().startsWith(baseUrl));
      expect(toApi.length).toBeGreaterThan(0);
      for (const request of toApi) {
        expect(request.headers()['range'], request.url()).toBeUndefined();
        expect(request.url()).not.toContain('originals/');
      }

      // The element is pointed straight at the store, which is the mechanism behind all of it.
      expect((await audioState(page)).src.startsWith(STORE_ORIGIN)).toBe(true);
    } finally {
      await page.context().close();
    }
  }, 180_000);

  it('mints the grant through the API before any of it', async () => {
    const { page, requests } = await openTeaching(recordingId);
    try {
      const grants = requests.filter((request) =>
        request.url().startsWith(`${baseUrl}${API_PREFIX}/recordings/${recordingId}/playback`),
      );
      expect(grants).toHaveLength(1);
    } finally {
      await page.context().close();
    }
  }, 180_000);
});

describe('a grant that dies mid-listen is replaced without the member noticing', () => {
  it('recovers the position and the play state after the element errors', async () => {
    const { page, requests } = await openTeaching(recoveryId);
    const grants = () =>
      requests.filter((request) =>
        request.url().startsWith(`${baseUrl}${API_PREFIX}/recordings/${recoveryId}/playback`),
      ).length;
    try {
      await page.getByRole('slider', { name: 'Position' }).fill('30000');

      /*
       * **The seek landed, and landed here.** Bounded above as well as below, because the failure
       * this guards against is not "it never got past 30" but "it is somewhere else entirely" — a
       * restored position arriving after the seek, which is what a stored position on a shared
       * teaching used to do. Unbounded, the block would sail past that and go on to measure a second
       * it had not chosen.
       */
      await expect
        .poll(async () => (await audioState(page)).currentTime, { timeout: 30_000 })
        .toBeGreaterThan(29);
      expect((await audioState(page)).currentTime).toBeLessThan(45);

      await page.getByRole('button', { name: 'Play' }).first().click();
      await expect
        .poll(async () => (await audioState(page)).paused, { timeout: 30_000 })
        .toBe(false);

      const before = await audioState(page);
      expect(before.currentTime).toBeLessThan(45);
      const grantsBefore = grants();
      expect(before.paused).toBe(false);
      expect(grantsBefore).toBe(1);

      // Kill the URL under the element the way an expiry would: the source stops resolving and the
      // element raises `error`. Nothing is told to renew — the player notices.
      await page.evaluate(() => {
        const element = document.querySelector('audio');
        if (element === null) return;
        element.src = 'http://127.0.0.1:1/this-grant-is-dead.wav';
        element.load();
      });

      // A second grant was asked for — which is the claim. (The URL itself can come back byte for
      // byte identical: a presigned `GET` is a function of the key, the expiry window and the
      // second it was signed in, so two mints inside one second agree. Counting the requests says
      // what comparing the strings cannot.)
      await expect.poll(grants, { timeout: 60_000 }).toBe(grantsBefore + 1);

      // Back where it was, still playing, and pointed at the store again.
      await expect
        .poll(async () => (await audioState(page)).src.startsWith(STORE_ORIGIN), {
          timeout: 60_000,
        })
        .toBe(true);
      await expect
        .poll(async () => (await audioState(page)).paused, { timeout: 60_000 })
        .toBe(false);
      const after = await audioState(page);
      expect(after.currentTime).toBeGreaterThan(before.currentTime - 2);

      // And the device still knows what it is playing (3.2.6): the swap replaced the element's
      // source, and the teaching was named to the session again on the other side of it.
      await expect
        .poll(async () => (await sessionState(page)).playbackState, { timeout: 30_000 })
        .toBe('playing');
      expect((await sessionState(page)).metadata?.title).toBe(RECOVERY_TITLE);
    } finally {
      await page.context().close();
    }
  }, 240_000);
});

describe('the transport is mounted app-wide', () => {
  it('keeps playing while the member walks back to the library', async () => {
    const { page } = await openTeaching(recordingId);
    try {
      await page.getByRole('button', { name: 'Play' }).first().click();
      await expect
        .poll(async () => (await audioState(page)).currentTime, { timeout: 30_000 })
        .toBeGreaterThan(1);

      // A client-side navigation, not a reload: the element lives in the member layout, which is
      // exactly what this is about.
      // Through the menu's own link: the back control steps back through history now, and this
      // page was opened from the dashboard the sign-in landed on.
      await page.getByRole('button', { name: 'Menu' }).click();
      await page.getByRole('link', { name: 'All series' }).click();
      await page.waitForURL(`${baseUrl}${MEMBER_SERIES_PAGE_PATH}`, { timeout: 30_000 });

      const bar = page.getByRole('region', { name: 'Player' });
      await expect.poll(() => bar.count(), { timeout: 30_000 }).toBe(1);
      expect(await bar.textContent()).toContain(TITLE);

      const onTheLibrary = await audioState(page);
      expect(onTheLibrary.paused).toBe(false);
      await expect
        .poll(async () => (await audioState(page)).currentTime, { timeout: 30_000 })
        .toBeGreaterThan(onTheLibrary.currentTime + 0.5);
    } finally {
      await page.context().close();
    }
  }, 240_000);

  it('points at the other teaching when a second one is opened', async () => {
    const { page } = await openTeaching(recordingId);
    try {
      await page.goto(`${baseUrl}${recordingPagePath(secondId)}`, {
        waitUntil: 'domcontentloaded',
      });
      const bar = page.getByRole('region', { name: 'Player' });
      await expect
        .poll(async () => (await bar.textContent()) ?? '', { timeout: 30_000 })
        .toContain(SECOND_TITLE);
    } finally {
      await page.context().close();
    }
  }, 240_000);
});

/**
 * **The transport's tile** (scope plan 2.4, 2.5.4) — `bottom-navigation/default.png`.
 *
 * The slot at the left of the bar is a thumbnail in the reference, and it carries the cover of the
 * *series* the playing teaching belongs to — a recording has no artwork of its own. The tile
 * stands alone rather than beside a title, so unlike every other cover in this scope it is
 * **labelled** (scope prd 4.3).
 *
 * Each assertion waits for the bar — which is on the page in both the covered and the coverless
 * case — and then reads the tile synchronously, so a run where the tile is correctly absent costs
 * nothing rather than a poll window.
 */
describe('the transport shows the cover of what is playing', () => {
  it('shows the series` cover in the left slot', async () => {
    const { page } = await openTeaching(coveredId);
    try {
      const bar = page.getByRole('region', { name: 'Player' });
      await expect
        .poll(async () => (await bar.textContent()) ?? '', { timeout: 30_000 })
        .toContain(COVERED_TITLE);

      const tile = bar.locator('img');
      expect(await tile.count()).toBe(1);
      expect(await tile.getAttribute('src')).toContain(COVER_KEY);
    } finally {
      await page.context().close();
    }
  }, 240_000);

  it('labels the tile with the series, because it stands alone', async () => {
    const { page } = await openTeaching(coveredId);
    try {
      const bar = page.getByRole('region', { name: 'Player' });
      await expect
        .poll(async () => (await bar.textContent()) ?? '', { timeout: 30_000 })
        .toContain(COVERED_TITLE);

      // Named, not decorative — the opposite of every other cover in this scope, and the reason is
      // that there is no series title rendered beside it to say the same thing.
      const tile = bar.locator('img');
      expect(await tile.count()).toBe(1);
      expect(await tile.getAttribute('alt')).toBe(coveredSeriesTitle);
    } finally {
      await page.context().close();
    }
  }, 240_000);

  it('keeps the cover in the slot when the member walks to the library', async () => {
    const { page } = await openTeaching(coveredId);
    try {
      await page.getByRole('button', { name: 'Play' }).first().click();
      await expect
        .poll(async () => (await audioState(page)).currentTime, { timeout: 30_000 })
        .toBeGreaterThan(1);

      // Through the menu rather than the back control: this teaching is in a series, so back goes
      // to the study. What matters here is only that the walk is client-side, so the bar survives.
      await page.getByRole('button', { name: 'Menu' }).click();
      await page
        .getByRole('list', { name: 'Navigation' })
        .getByRole('link', { name: 'All series' })
        .click();
      await page.waitForURL(`${baseUrl}${MEMBER_SERIES_PAGE_PATH}`, { timeout: 30_000 });

      // The bar is in the member layout and never remounts, so the cover it holds is the one it was
      // opened with — it is not re-fetched by the screen that happens to be under it.
      const bar = page.getByRole('region', { name: 'Player' });
      await expect.poll(() => bar.count(), { timeout: 30_000 }).toBe(1);
      const tile = bar.locator('img');
      expect(await tile.count()).toBe(1);
      expect(await tile.getAttribute('src')).toContain(COVER_KEY);
    } finally {
      await page.context().close();
    }
  }, 240_000);

  it('leaves the title and no image for a teaching that belongs to no series', async () => {
    // `recordingId` is in no series at all (scope prd 3.2.6) — the ordinary case, not a degraded
    // one. The slot falls back to what a member actually needs to know is playing.
    const { page } = await openTeaching(recordingId);
    try {
      const bar = page.getByRole('region', { name: 'Player' });
      await expect
        .poll(async () => (await bar.textContent()) ?? '', { timeout: 30_000 })
        .toContain(TITLE);

      expect(await bar.locator('img').count()).toBe(0);
    } finally {
      await page.context().close();
    }
  }, 240_000);
});

/**
 * **The notes store cannot reach playback** (Task 1.6, criterion 1.6.3).
 *
 * `player-context.tsx` gained a second fetch, and it owns the `<audio>` element, the grant and the
 * renewal ticker. Three specific regressions are what active-scope architecture § 5.1 names as the
 * risk of that, and each is driven here rather than reviewed.
 */
describe('the notes the player now holds cannot reach the audio', () => {
  it('plays through a notes failure, and mints no second grant for it', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const asked: { readonly url: string; readonly at: number }[] = [];
    let notesRefusedAt: number | null = null;
    try {
      await page.goto(`${baseUrl}/sign-in`, { waitUntil: 'domcontentloaded' });
      await page.getByLabel('Email').fill(member.email);
      await page.getByLabel('Password').fill(member.password);
      await page.getByRole('button', { name: 'Sign in' }).click();
      await page.waitForURL(`${baseUrl}${DASHBOARD_PAGE_PATH}`, { timeout: 30_000 });

      // Listened for from here, not from sign-in: the dashboard restores this member's last
      // teaching into the transport and mints a grant of its own for it — a fact about the
      // landing, not about the notes. Each request is stamped, because the claim below is about
      // *when* a grant was asked for, not how many there were.
      page.on('request', (request) => asked.push({ url: request.url(), at: Date.now() }));

      // **Held, then refused** — so the failure lands while the member is already listening. A
      // request that had already failed before the play press would let a `pause()` in the failure
      // path pass unnoticed, which is precisely the regression this is about.
      await page.route(`**${API_PREFIX}${recordingNotesPath(recordingId)}`, async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 6_000));
        notesRefusedAt = Date.now();
        await route.abort();
      });

      await page.goto(`${baseUrl}${recordingPagePath(recordingId)}`, {
        waitUntil: 'domcontentloaded',
      });
      await expect
        .poll(async () => (await audioState(page)).duration, { timeout: 60_000 })
        .toBeGreaterThan(TEACHING_SECONDS - 5);

      await page.getByRole('button', { name: 'Play' }).first().click();
      await expect
        .poll(async () => (await audioState(page)).currentTime, { timeout: 30_000 })
        .toBeGreaterThan(1);
      const listening = await audioState(page);

      // Past the moment the notes request gives up.
      await new Promise((resolve) => setTimeout(resolve, 9_000));

      const after = await audioState(page);
      expect(after.paused).toBe(false);
      expect(after.currentTime).toBeGreaterThan(listening.currentTime + 1);
      // The same source, so nothing re-pointed the element on the way through.
      expect(after.src).toBe(listening.src);

      // And the notes never asked for a grant. The claim is about the failure, so it is asserted
      // against the moment of the failure: nothing asked for a grant from the refusal onwards.
      // Not "exactly one grant across the visit", because the element's own error path renews a
      // grant by design, and a transient media error while the page was still loading — which a
      // machine under the whole suite's load does produce — would fail that count for a reason
      // that has nothing to do with the notes.
      const grantUrl = `${baseUrl}${API_PREFIX}${recordingPlaybackPath(recordingId)}`;
      const grants = asked.filter((request) => request.url === grantUrl);
      expect(grants.length).toBeGreaterThanOrEqual(1);
      expect(notesRefusedAt).not.toBeNull();
      expect(grants.filter((request) => request.at >= (notesRefusedAt ?? 0))).toHaveLength(0);
    } finally {
      await context.close();
    }
  }, 240_000);

  it('keeps the early return, so re-opening what is loaded does not re-point the element', async () => {
    const { page, requests } = await openTeaching(recordingId);
    try {
      await page.getByRole('button', { name: 'Play' }).first().click();
      await expect
        .poll(async () => (await audioState(page)).currentTime, { timeout: 30_000 })
        .toBeGreaterThan(1);
      const listening = await audioState(page);

      // Away and back by client-side navigation, which calls `open()` again with the same teaching.
      // Through the menu's own link: the back control steps back through history now, and this
      // page was opened from the dashboard the sign-in landed on.
      await page.getByRole('button', { name: 'Menu' }).click();
      await page.getByRole('link', { name: 'All series' }).click();
      await page.waitForURL(`${baseUrl}${MEMBER_SERIES_PAGE_PATH}`, { timeout: 30_000 });
      // Back through history is a client-side step too, under the same provider.
      await page.goBack();
      await page.waitForURL(`${baseUrl}${recordingPagePath(recordingId)}`, { timeout: 30_000 });

      // The page's own load — the recording and the position — has to finish before the state is
      // read: an `open()` that re-pointed the element would do it a round trip *after* the URL
      // changed, and reading the moment the URL settles would miss it entirely.
      await new Promise((resolve) => setTimeout(resolve, 4_000));

      const back = await audioState(page);
      expect(back.paused).toBe(false);
      // The same source, still running — a re-point would have reset `currentTime` to zero.
      expect(back.src).toBe(listening.src);
      expect(back.currentTime).toBeGreaterThan(listening.currentTime);

      // And exactly one grant across the whole visit.
      expect(
        requests.filter(
          (request) =>
            request.url() === `${baseUrl}${API_PREFIX}${recordingPlaybackPath(recordingId)}`,
        ),
      ).toHaveLength(1);
    } finally {
      await page.context().close();
    }
  }, 240_000);
});

/**
 * **The lock screen and the headset drive the player** ([3.2.6](docs/project/prd.md)).
 *
 * The ticket: a member paused a teaching, locked the phone, and neither the headset's button nor
 * the lock screen's would play it again — they had to unlock, find the app and press play there.
 * Both buttons reach a page through the Media Session API, and the page had registered nothing on
 * it, so each press went to the platform's default, which iOS stops honouring once a paused page
 * has been in the background a while.
 *
 * {@link MEDIA_SESSION_WATCH} stands where the platform stands and {@link pressFromLockScreen}
 * does what it does with a button. What a real lock screen then *draws* is the operator's device
 * steps, which no browser can run.
 */
describe('the lock screen and the headset button drive the player', () => {
  it('registers play, pause, stop, the two ten-second jumps and seek-to', async () => {
    const { page } = await openTeaching(lockScreenId, { watchMediaSession: true });
    try {
      // Registered on the session, not on the element — so once, at mount, for whichever teaching
      // is loaded when a button is pressed. No `previoustrack` or `nexttrack`: a teaching has no
      // neighbour the player knows about, and an unregistered button is one the platform does not draw.
      expect((await sessionState(page)).registered).toEqual([
        'pause',
        'play',
        'seekbackward',
        'seekforward',
        'seekto',
        'stop',
      ]);
    } finally {
      await page.context().close();
    }
  }, 180_000);

  it('names the teaching, its series as the artist and the series` cover to the device', async () => {
    const { page } = await openTeaching(coveredId);
    try {
      await expect
        .poll(async () => (await sessionState(page)).metadata?.title, { timeout: 30_000 })
        .toBe(COVERED_TITLE);
      const { metadata } = await sessionState(page);
      expect(metadata?.artist).toBe(coveredSeriesTitle);
      expect(metadata?.artwork).toHaveLength(1);
      expect(metadata?.artwork[0]).toContain(COVER_KEY);
    } finally {
      await page.context().close();
    }
  }, 180_000);

  it('names a teaching in no series by its title alone', async () => {
    const { page } = await openTeaching(recordingId);
    try {
      await expect
        .poll(async () => (await sessionState(page)).metadata?.title, { timeout: 30_000 })
        .toBe(TITLE);
      // No artist and no artwork rather than a placeholder — what every surface gives such a teaching.
      const { metadata } = await sessionState(page);
      expect(metadata?.artist).toBe('');
      expect(metadata?.artwork).toEqual([]);
    } finally {
      await page.context().close();
    }
  }, 180_000);

  it('plays again from the lock screen after a pause in the app, and declares each state', async () => {
    const { page } = await openTeaching(lockScreenId, { watchMediaSession: true });
    const paused = async () => (await audioState(page)).paused;
    const declared = async () => (await sessionState(page)).playbackState;
    try {
      // The ticket's sequence: play in the app, pause in the app, then the button.
      await page.getByRole('button', { name: 'Play', exact: true }).first().click();
      await expect.poll(paused, { timeout: 30_000 }).toBe(false);
      await expect.poll(declared, { timeout: 30_000 }).toBe('playing');

      await page.getByRole('button', { name: 'Pause', exact: true }).first().click();
      await expect.poll(paused, { timeout: 30_000 }).toBe(true);
      await expect.poll(declared, { timeout: 30_000 }).toBe('paused');
      const atPause = await audioState(page);

      await pressFromLockScreen(page, 'play');
      await expect.poll(paused, { timeout: 30_000 }).toBe(false);
      await expect.poll(declared, { timeout: 30_000 }).toBe('playing');
      // From where it was paused, and on: a resume, not a restart.
      await expect
        .poll(async () => (await audioState(page)).currentTime, { timeout: 30_000 })
        .toBeGreaterThan(atPause.currentTime + 0.5);

      await pressFromLockScreen(page, 'pause');
      await expect.poll(paused, { timeout: 30_000 }).toBe(true);
      await expect.poll(declared, { timeout: 30_000 }).toBe('paused');
    } finally {
      await page.context().close();
    }
  }, 180_000);

  it('jumps ten seconds either way and seeks to a moment, whatever offset the platform suggests', async () => {
    const { page } = await openTeaching(lockScreenId, { watchMediaSession: true });
    // Paused throughout, so a seek lands exactly where it was sent.
    const near = (seconds: number) =>
      expect
        .poll(async () => Math.abs((await audioState(page)).currentTime - seconds) < 0.25, {
          timeout: 30_000,
        })
        .toBe(true);
    try {
      await page.getByRole('slider', { name: 'Position' }).fill('40000');
      await near(40);

      await pressFromLockScreen(page, 'seekforward');
      await near(50);
      // The platform's own suggestion is ignored: the step is the product's ten seconds (3.2.9),
      // the same as the bar's, so the two surfaces never move by different amounts.
      await pressFromLockScreen(page, 'seekbackward', { seekOffset: 30 });
      await near(40);

      await pressFromLockScreen(page, 'seekto', { seekTime: 15 });
      await near(15);
    } finally {
      await page.context().close();
    }
  }, 180_000);

  it('tells the device the duration, the position and the rate, and the rate again when it changes', async () => {
    const { page } = await openTeaching(lockScreenId, { watchMediaSession: true });
    try {
      await page.getByRole('button', { name: 'Play', exact: true }).first().click();
      await expect
        .poll(async () => (await audioState(page)).currentTime, { timeout: 30_000 })
        .toBeGreaterThan(1);

      const { position } = await sessionState(page);
      expect(position).not.toBeNull();
      expect(position?.duration).toBeGreaterThan(TEACHING_SECONDS - 5);
      expect(position?.position).toBeGreaterThan(0);
      expect(position?.position).toBeLessThanOrEqual(position?.duration ?? 0);
      // Whatever the element is playing at — the speed is a property of the account (3.2.4), and
      // this member's was set by the speed block above — is what the device was told.
      const rate = (await audioState(page)).rate;
      expect(position?.playbackRate).toBe(rate);

      // The device extrapolates its clock from the last rate it was told, so a rate change has to
      // be declared or the lock screen's clock drifts from the sound.
      const next = nextPlaybackSpeed(rate);
      await page.getByRole('button', { name: /Playback speed/ }).click();
      await expect.poll(async () => (await audioState(page)).rate, { timeout: 30_000 }).toBe(next);
      await expect
        .poll(async () => (await sessionState(page)).position?.playbackRate, { timeout: 30_000 })
        .toBe(next);
    } finally {
      await page.context().close();
    }
  }, 180_000);

  it('leaves a paused teaching`s stale grant alone, plays it at once on the press, and swaps it mid-listen', async () => {
    /*
     * **The grant is answered as nearly out of time.** The URL is the store's real one and good for
     * an hour; only `expiresAt` is brought inside the renewal margin, so what the player holds is a
     * grant its ticker would ordinarily replace at the next tick. Only the first answer is bent:
     * the one the press below asks for is real, so the test ends with a player in its ordinary
     * state rather than one renewing every fifteen seconds.
     */
    let answered = 0;
    const { page, requests } = await openTeaching(lockScreenId, {
      watchMediaSession: true,
      prepare: async (fresh) => {
        await fresh.route(`**${API_PREFIX}${recordingPlaybackPath(lockScreenId)}`, async (route) => {
          answered += 1;
          if (answered > 1) {
            await route.continue();
            return;
          }
          const response = await route.fetch();
          const grant = (await response.json()) as PlaybackGrantPayload;
          await route.fulfill({
            response,
            json: { ...grant, expiresAt: new Date(Date.now() + 60_000).toISOString() },
          });
        });
      },
    });
    const grants = () =>
      requests.filter((request) =>
        request.url().startsWith(`${baseUrl}${API_PREFIX}${recordingPlaybackPath(lockScreenId)}`),
      ).length;
    try {
      expect(grants()).toBe(1);
      await page.getByRole('slider', { name: 'Position' }).fill('20000');
      await expect
        .poll(async () => (await audioState(page)).currentTime, { timeout: 30_000 })
        .toBeGreaterThan(19);
      expect((await audioState(page)).paused).toBe(true);

      /*
       * Through at least one renewal tick — they are fifteen seconds apart — with the transport at
       * rest. **No second grant**: a swap is `load()`, and `load()` on a paused element is what
       * takes the lock screen's controls away, so a grant going stale under a pause is left where
       * it is. (Before this, the ticker swapped it regardless, and a member who paused for most of
       * an hour came back to a lock screen with nothing on it.)
       */
      await new Promise((resolve) => setTimeout(resolve, 20_000));
      expect(grants()).toBe(1);
      const resting = await audioState(page);
      expect(resting.paused).toBe(true);
      expect(resting.currentTime).toBeGreaterThan(19);

      /*
       * The press — from the lock screen, where the ticket's member was. A grant inside the margin
       * still serves, so the press **plays at once**, inside the command: a play that waited for a
       * renewal would run after a fetch and a `load()`, which a hidden iOS page refuses (the Apple
       * Watch ticket, `press.ts`). With sound playing the transport is no longer at rest, and the
       * ticker swaps the grant mid-listen, carrying the position across.
       */
      await pressFromLockScreen(page, 'play');
      await expect
        .poll(async () => (await audioState(page)).paused, { timeout: 30_000 })
        .toBe(false);
      await expect.poll(grants, { timeout: 30_000 }).toBe(2);
      await expect
        .poll(async () => (await audioState(page)).paused, { timeout: 60_000 })
        .toBe(false);
      const after = await audioState(page);
      expect(after.src.startsWith(STORE_ORIGIN)).toBe(true);
      expect(after.currentTime).toBeGreaterThan(19);
      expect(after.currentTime).toBeLessThan(40);

      // And the session came through the swap whole: the state, the name, and every button.
      await expect
        .poll(async () => (await sessionState(page)).playbackState, { timeout: 30_000 })
        .toBe('playing');
      const session = await sessionState(page);
      expect(session.metadata?.title).toBe(LOCK_SCREEN_TITLE);
      expect(session.registered).toHaveLength(6);
    } finally {
      await page.context().close();
    }
  }, 240_000);

  it('swaps a grant already past its expiry on the press, and plays on the other side', async () => {
    // As above, but the first grant is answered as already dead: there is nothing to play until
    // a fresh one arrives, so this press — and only this kind — goes through a renewal first.
    let answered = 0;
    const { page, requests } = await openTeaching(lockScreenId, {
      watchMediaSession: true,
      prepare: async (fresh) => {
        await fresh.route(`**${API_PREFIX}${recordingPlaybackPath(lockScreenId)}`, async (route) => {
          answered += 1;
          if (answered > 1) {
            await route.continue();
            return;
          }
          const response = await route.fetch();
          const grant = (await response.json()) as PlaybackGrantPayload;
          await route.fulfill({
            response,
            json: { ...grant, expiresAt: new Date(Date.now() - 1_000).toISOString() },
          });
        });
      },
    });
    const grants = () =>
      requests.filter((request) =>
        request.url().startsWith(`${baseUrl}${API_PREFIX}${recordingPlaybackPath(lockScreenId)}`),
      ).length;
    try {
      expect(grants()).toBe(1);
      await page.getByRole('slider', { name: 'Position' }).fill('20000');
      await expect
        .poll(async () => (await audioState(page)).currentTime, { timeout: 30_000 })
        .toBeGreaterThan(19);

      await pressFromLockScreen(page, 'play');
      await expect.poll(grants, { timeout: 30_000 }).toBe(2);
      await expect
        .poll(async () => (await audioState(page)).paused, { timeout: 60_000 })
        .toBe(false);
      const after = await audioState(page);
      expect(after.currentTime).toBeGreaterThan(19);
      expect(after.currentTime).toBeLessThan(40);
    } finally {
      await page.context().close();
    }
  }, 180_000);
});
