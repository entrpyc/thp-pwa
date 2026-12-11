'use client';

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  MAX_SEARCH_QUERY_LENGTH,
  RECORDING_SEARCH_DEBOUNCE_MS,
  RECORDING_SEARCH_MIN_LENGTH,
  defaultRecordingSearchRequest,
  formatTimecode,
  searchPath,
  type RecordingView,
  type SearchHit,
  type SearchPayload,
} from '@thp/shared';
import { ApiClientError, apiFetch } from '@/client/api-client';
import { track } from '@/client/observability/analytics';
import { useOffline } from '@/client/offline/hooks';
import { usePlayer } from '../../player-context';
import { HitBody, Scores } from '../../search/search-hit';
import hitStyles from '../../search/search.module.css';
import screen from '../../screens.module.css';
import { toLoaded } from './recording-content';
import styles from './recording-search.module.css';

/**
 * **Search inside this teaching** ([3.10.12](docs/project/prd.md)) — the library's search, scoped
 * by `?recording=` to the teaching in front of the member.
 *
 * **Where it sits: behind the `Search` tab, the last in the strip.** It was a box between the
 * heading and the strip at first; the operator moved it into a tab of its own, so the page opens
 * on the teaching and searching it is a destination like the transcript or the chapters. The
 * field is the reference's pill (`pages/recording.png` draws one over its list): magnifier left,
 * the clear control right. A press on the tab puts the focus in it.
 *
 * **What was typed outlives the panel.** The panel is unmounted when another tab opens, so the
 * page holds the text (`initialQuery`, `onQueryChange`) and a member who comes back finds the
 * search they left — answered from the server's cache, which spends nothing.
 *
 * **As you type, but not per keystroke.** Every search spends one provider call and one unit of
 * `SEARCH_BUDGET_PER_HOUR`, so the box waits for a pause of `RECORDING_SEARCH_DEBOUNCE_MS` and for
 * `RECORDING_SEARCH_MIN_LENGTH` characters; Enter searches at once at any length. The same query
 * asked again is answered by the server's cache and spends nothing. A slower answer to an older
 * query is dropped rather than drawn over a newer one.
 *
 * **A press plays from the moment and stays on the page.** Every result with a moment is one
 * control: it hands the moment to the transport — `playFromMs` when the transport holds this
 * teaching, `openAndPlay` when it holds another — and the member keeps their place here. A note
 * on the whole teaching has no moment and is printed without a control.
 *
 * **Offline it says so.** The rest of this page works from the device (`client/offline`); search
 * needs the server, so while the device is offline the box says that instead of searching, and
 * searches what is typed once the connection is back.
 */

type Outcome =
  | { readonly status: 'idle' }
  | { readonly status: 'loading' }
  | {
      readonly status: 'done';
      readonly payload: SearchPayload;
      readonly hits: readonly SearchHit[];
      readonly hasMore: boolean;
      readonly loadingMore: boolean;
    }
  | { readonly status: 'refused'; readonly message: string }
  | { readonly status: 'unavailable' };

/** The query as the server will read it: trimmed, whitespace collapsed. */
function normalise(text: string): string {
  return text.trim().replace(/\s+/g, ' ');
}

export function RecordingSearch({
  recording,
  initialQuery = '',
  onQueryChange,
  autoFocus = false,
}: {
  recording: RecordingView;
  /** What the box holds when the panel mounts: the text left in it before another tab was opened. */
  initialQuery?: string;
  /** Told every change to the box, so the page can hand the text back as `initialQuery`. */
  onQueryChange?: (text: string) => void;
  /** Whether the field takes the focus on mount: true after a press on the tab, false on a page load. */
  autoFocus?: boolean;
}) {
  const player = usePlayer();
  const offline = useOffline();
  const recordingId = recording.id;

  const [draft, setDraftText] = useState(initialQuery);
  /**
   * The query being answered; `''` is none. Set by the pause after typing, or by Enter — and, on
   * the way back to the tab, by the text that was left in the box, with no pause to wait out.
   */
  const [asked, setAsked] = useState(() => {
    const left = normalise(initialQuery);
    return left.length >= RECORDING_SEARCH_MIN_LENGTH ? left : '';
  });
  const setDraft = (text: string) => {
    setDraftText(text);
    onQueryChange?.(text);
  };
  const [outcome, setOutcome] = useState<Outcome>({ status: 'idle' });
  const input = useRef<HTMLInputElement | null>(null);

  // The pause after typing. Too short a query clears the answer rather than waiting on it.
  useEffect(() => {
    const query = normalise(draft);
    if (query.length < RECORDING_SEARCH_MIN_LENGTH) {
      // Enter may have asked for a shorter one; it stands until the box changes again.
      if (query !== asked) setAsked('');
      return;
    }
    if (query === asked) return;
    const timer = window.setTimeout(() => setAsked(query), RECORDING_SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `asked` follows `draft`, not the reverse
  }, [draft]);

  // The search itself, once per asked query — and again when the connection comes back.
  useEffect(() => {
    if (asked === '' || !offline.online) {
      setOutcome({ status: 'idle' });
      return;
    }
    let live = true;
    const request = { ...defaultRecordingSearchRequest(recordingId), query: asked };
    setOutcome({ status: 'loading' });
    void apiFetch<SearchPayload>(searchPath(request), { credentials: 'include' })
      .then((payload) => {
        if (!live) return;
        setOutcome({ status: 'done', payload, hits: payload.hits, hasMore: payload.hasMore, loadingMore: false });
        track('search_submitted', {
          scope: 'recording',
          blend: request.blend,
          per_teaching: 'all',
          kind_segment: request.kinds.includes('segment'),
          kind_chapter: request.kinds.includes('chapter'),
          kind_note: request.kinds.includes('note'),
          kind_summary: request.kinds.includes('summary'),
          kind_recording: request.kinds.includes('recording'),
          result_count: payload.hits.length,
          meaning_available: payload.meaningAvailable,
        });
      })
      .catch((caught: unknown) => {
        if (!live) return;
        // The budget spent or a refused request is said in the server's words; anything else is
        // "unavailable", and if it was the connection the offline line takes over on its own.
        if (
          caught instanceof ApiClientError &&
          (caught.code === 'rate_limited' || caught.code === 'invalid_input')
        ) {
          setOutcome({ status: 'refused', message: caught.message });
        } else {
          setOutcome({ status: 'unavailable' });
        }
      });
    return () => {
      live = false;
    };
  }, [asked, offline.online, recordingId]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAsked(normalise(draft));
  }

  function clear() {
    setDraft('');
    setAsked('');
    input.current?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape' && draft !== '') {
      event.preventDefault();
      clear();
    }
  }

  function showMore() {
    if (outcome.status !== 'done' || outcome.loadingMore) return;
    const shown = outcome;
    track('search_expanded', { offset: shown.hits.length });
    setOutcome({ ...shown, loadingMore: true });
    const request = { ...defaultRecordingSearchRequest(recordingId), query: asked, offset: shown.hits.length };
    void apiFetch<SearchPayload>(searchPath(request), { credentials: 'include' })
      .then((payload) => {
        setOutcome((current) =>
          current.status === 'done'
            ? { ...current, hits: [...current.hits, ...payload.hits], hasMore: payload.hasMore, loadingMore: false }
            : current,
        );
      })
      .catch(() => {
        setOutcome((current) => (current.status === 'done' ? { ...current, loadingMore: false } : current));
      });
  }

  function play(hit: SearchHit, startMs: number, rank: number) {
    track('search_result_opened', { action: 'play', kind: hit.kind, recording_id: recordingId, rank });
    if (player.loaded?.id === recordingId) player.playFromMs(startMs);
    else player.openAndPlay(toLoaded(recording), startMs);
  }

  const typed = normalise(draft);
  const waiting = typed.length >= RECORDING_SEARCH_MIN_LENGTH && typed !== asked;

  return (
    <section className={styles.region} aria-label="Search this teaching">
      <form className={styles.form} role="search" onSubmit={submit}>
        <label className={styles.field}>
          <span className={styles.icon} aria-hidden="true">
            <svg viewBox="0 0 24 24" width="18" height="18" focusable="false">
              <circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
              <path d="M16 16l4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </span>
          <span className={hitStyles.srOnly}>Search this teaching</span>
          <input
            ref={input}
            className={styles.input}
            type="search"
            name="q"
            value={draft}
            maxLength={MAX_SEARCH_QUERY_LENGTH}
            placeholder="Search this teaching"
            autoComplete="off"
            enterKeyHint="search"
            // Only after a press on the Search tab; a page opened on it leaves the focus alone.
            autoFocus={autoFocus}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
          />
        </label>
        {draft === '' ? null : (
          <button className={styles.clear} type="button" aria-label="Clear search" onClick={clear}>
            <span aria-hidden="true">×</span>
          </button>
        )}
      </form>

      {/* Nothing below the box until something is asked: the page under it is unchanged. */}
      {typed !== '' && !offline.online ? (
        <p className={styles.notice} role="status" data-state="offline">
          Search needs a connection. Everything else on this teaching still works offline.
        </p>
      ) : null}

      {offline.online && (outcome.status === 'loading' || (waiting && outcome.status !== 'done')) ? (
        <p className={screen.quiet} role="status">
          Searching…
        </p>
      ) : null}

      {offline.online && outcome.status === 'refused' ? (
        <p className={screen.failure} role="alert">
          {outcome.message}
        </p>
      ) : null}

      {offline.online && outcome.status === 'unavailable' ? (
        <p className={screen.failure} role="alert" data-state="unavailable">
          Search is unavailable right now. Check your connection and try again in a moment.
        </p>
      ) : null}

      {outcome.status === 'done' && !outcome.payload.meaningAvailable ? (
        <p className={hitStyles.notice} role="status">
          Showing matches on exact words only. Search by meaning is unavailable right now.
        </p>
      ) : null}

      {outcome.status === 'done' && outcome.hits.length === 0 ? (
        <p className={screen.quiet} role="status" data-state="empty">
          Nothing in this teaching matches “{outcome.payload.query}”.
        </p>
      ) : null}

      {outcome.status === 'done' && outcome.hits.length > 0 ? (
        <>
          <ul className={hitStyles.results} aria-label="Results in this teaching">
            {outcome.hits.map((hit, rank) => (
              <li key={hit.id} className={hitStyles.result}>
                {hit.startMs === null ? (
                  <div className={hitStyles.hit}>
                    <HitBody hit={hit} showTeaching={false} />
                  </div>
                ) : (
                  <button
                    className={`${hitStyles.hit} ${styles.hitButton}`}
                    type="button"
                    onClick={() => play(hit, hit.startMs ?? 0, rank)}
                  >
                    <span className={styles.moment}>
                      <span aria-hidden="true" className={hitStyles.hitTimeGlyph}>
                        ▶
                      </span>
                      <span className={styles.srOnlyInline}>Play from </span>
                      {formatTimecode(hit.startMs)}
                    </span>
                    <HitBody hit={hit} showTeaching={false} />
                  </button>
                )}
                {outcome.payload.showScores ? <Scores hit={hit} /> : null}
              </li>
            ))}
          </ul>
          {outcome.hasMore ? (
            <div className={hitStyles.more}>
              <button
                type="button"
                className={hitStyles.showMore}
                onClick={showMore}
                disabled={outcome.loadingMore}
              >
                {outcome.loadingMore ? 'Loading…' : 'Show more'}
              </button>
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
