'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  formatCitation,
  formatTimecode,
  groupScriptureByChapter,
  placedCitationKey,
  recordingScripturePath,
  scopedToChapter,
  type RecordingScripturePayload,
  type ScriptureReadingView,
} from '@thp/shared';
import { ApiClientError, apiFetch } from '@/client/api-client';
import { useRecordingContent } from './recording-content';
import styles from './scripture.module.css';

/**
 * **The `Scripture` tab of `pages/recording.png`** — the passages a teaching was built on.
 *
 * The reference draws the tab and **nothing draws the panel**
 * (scope prd), so this is `style-guide.md` filling it the way the
 * transcript and notes panels already do: one card per reference, the citation as its heading and
 * the verse text as its body.
 *
 * **Every reference says where it is cited** ([3.7.12](docs/project/prd.md)). On a teaching with
 * chapters the references sit under the chapter they are cited in, chapters in the order they
 * play; each carries the moment it is cited at, and pressing that moment plays the teaching from
 * there — the chapter list's play control, pointed at a passage instead of a chapter start. The
 * references that belong to no chapter, which is the ones an admin added by hand
 * ([3.7.10](docs/project/prd.md)), are one group after the chapters' own. A passage the teaching
 * returns to is listed each time ([3.7.11](docs/project/prd.md)).
 *
 * Four things it deliberately does not decide:
 *
 * - **Which references exist.** The payload is what an admin approved on a published teaching
 *   (scope prd 3.4.5); nothing here filters and nothing here could widen it.
 * - **What order they are in.** Playback order is the API's answer, and which chapter a moment
 *   falls in is `@thp/shared`'s — the same predicate the API scopes a chapter's tab with. The
 *   grouping here only walks the list it was given.
 * - **How a citation is spelled.** `formatCitation` is the review form's function too, so the two
 *   surfaces cannot drift.
 * - **Whether there is a tab at all.** That is the strip's decision, taken off the recording
 *   payload before this component is ever mounted (scope prd 3.4.4).
 *
 * **Fetched on mount**, which is the strip's "fetched when first opened"
 * (scope prd 3.4.6) — the panel exists only while the tab is open, so opening it
 * is what asks. **A failure stays inside it** (scope prd 3.4.7): the player, the
 * notes and the transcript are unaffected by anything that happens here.
 *
 * **Nothing in it navigates** (scope prd 3.4.8). A citation is text, because the
 * destination `project prd 3.7.6` would give it is the cross-referencing layer and that layer does
 * not exist — a link to nowhere is worse than no link. The moment beside it is a control rather
 * than a link for the same reason the chapter list's play is: it starts sound, here, and goes
 * nowhere.
 *
 * **It is now on two screens.** The now-playing view of `pages/player.png` mounts this same panel
 * for the teaching that is playing (scope prd 3.3.3; scope tdd 1.7), which is what stops that view
 * from being a second reading of the same passages under different rules. Nothing about the panel
 * changed to allow it: it already took a recording id and already read the one route, and the
 * empty case it already states is what scope prd 3.3.6 asks that view for. The chapters and the
 * play it needs come from {@link useRecordingContent}, which answers with the page's own when a
 * page provides them and with the player's — the teaching being heard — when none does.
 */
export function ScripturePanel({
  recordingId,
  chapterId = null,
}: {
  recordingId: string;
  /**
   * **The chapter this panel is scoped to**, or `null` for the whole teaching
   * ([3.22.14](docs/project/prd.md)).
   *
   * A chapter *id* rather than a span, because the span is the server's to compute from the same
   * list the client holds (project tdd 5.9) — so neither side sends the other a boundary, and a
   * panel cannot ask for a stretch of teaching that is not a chapter.
   */
  chapterId?: string | null;
}) {
  const [references, setReferences] = useState<readonly ScriptureReadingView[] | null>(null);
  const [translation, setTranslation] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const content = useRecordingContent();

  /*
   * **Grouped by chapter on the teaching's own tab, and not on a chapter's.** A chapter page's list
   * is already one chapter's worth ([3.22.14](docs/project/prd.md)), so a heading naming the
   * chapter would repeat the page's title over every list.
   *
   * Chapters still unknown — the first fetch in flight, or failed — read as none, which draws the
   * references as one list in playback order. That is the honest fallback: every passage and every
   * moment is still there, and a failed chapter fetch does not take the scripture with it.
   */
  const chapters = content.chapters;
  const groups = useMemo(
    () =>
      references === null
        ? []
        : groupScriptureByChapter(references, chapterId === null ? (chapters ?? []) : []),
    [chapterId, chapters, references],
  );
  // One group that belongs to no chapter is a teaching with no chapters, a chapter's own list, or
  // a list nobody placed: there is nothing to tell apart, so nothing is headed.
  const headed = groups.some((group) => group.chapter !== null);

  useEffect(() => {
    let live = true;

    const path = recordingScripturePath(recordingId);
    void apiFetch<RecordingScripturePayload>(
      chapterId === null ? path : scopedToChapter(path, chapterId),
      { credentials: 'include' },
    )
      .then((payload) => {
        if (!live) return;
        setReferences(payload.references);
        setTranslation(payload.translation);
        setFailure(null);
      })
      .catch((caught: unknown) => {
        if (!live) return;
        setReferences(null);
        setFailure(
          caught instanceof ApiClientError
            ? caught.message
            : 'Could not load this teaching’s scripture. Check your connection and try again.',
        );
      });

    return () => {
      live = false;
    };
  }, [chapterId, recordingId]);

  return (
    <section className={styles.panel} aria-label="Scripture">
      {failure !== null ? (
        <p className={styles.failure}>{failure}</p>
      ) : references === null ? (
        <p className={styles.quiet}>Loading the scripture…</p>
      ) : references.length === 0 ? (
        <p className={styles.quiet}>
          {chapterId === null
            ? // Reachable only if the list emptied between the page load that drew the tab and this
              // fetch — an admin approving an empty list in the meantime. It says so rather than
              // showing an empty box.
              'This teaching has no scripture references.'
            : /*
               * A chapter with no citations anchored inside it, which is **ordinary** rather than
               * exceptional ([3.22.14](docs/project/prd.md), [3.7.10](docs/project/prd.md)): a
               * reference the transcript gave no position for belongs to the recording rather than
               * to any chapter, so it is read on the teaching's own tab — and this says where.
               */
              'No scripture is cited in this chapter. The teaching’s own page lists every passage it was built on.'}
        </p>
      ) : (
        <>
          {/*
            **Which translation these words are** (`project prd` 3.7.9). The product holds one and
            offers no choice between translations, so the only thing a member can be told is which
            one they are reading — said once above the list rather than on every card, because it is
            true of all of them.
          */}
          <p className={styles.translation}>{translation}</p>
          {headed ? (
            groups.map((group) => (
              <section
                className={styles.group}
                key={group.chapter?.id ?? 'no-chapter'}
                aria-label={group.chapter?.title ?? NO_CHAPTER_TITLE}
              >
                {group.chapter === null ? (
                  <h3 className={styles.groupHead}>
                    <span className={styles.groupTitle}>{NO_CHAPTER_TITLE}</span>
                  </h3>
                ) : (
                  <h3 className={styles.groupHead}>
                    <span className={styles.position}>{group.chapter.position}</span>
                    <span className={styles.groupTitle}>{group.chapter.title}</span>
                    <time
                      className={styles.groupStart}
                      dateTime={`PT${Math.round(group.chapter.startMs / 1000)}S`}
                    >
                      {formatTimecode(group.chapter.startMs)}
                    </time>
                  </h3>
                )}
                <References
                  references={group.references}
                  level="h4"
                  onPlay={content.playFromMs}
                />
              </section>
            ))
          ) : (
            <References references={references} level="h3" onPlay={content.playFromMs} />
          )}
        </>
      )}
    </section>
  );
}

/**
 * What the group after the chapters is called. It says what a member is looking at — passages the
 * teaching is built on that no one moment of it cites — rather than how the list was arrived at,
 * which is an operator's record and not a reader's business.
 */
const NO_CHAPTER_TITLE = 'Across the whole teaching';

/**
 * **One list of references, each a card** — the citation as its heading, the moment it is cited at
 * beside it, and the passage under both.
 *
 * **The key is the passage *and* its moment** ([3.7.11](docs/project/prd.md)). A passage cited in
 * two chapters is two references, and on a teaching with no chapters they are siblings in one
 * list — where a key made of the citation alone would be the same key twice.
 *
 * **The moment is the one control on the card, and it plays** ([3.7.12](docs/project/prd.md)).
 * Named in full for a screen reader, because "04:20" alone is a number: it says what the press
 * does and which passage it is about. A reference with no moment has no control, rather than a
 * disabled one — there is nowhere for it to go.
 */
function References({
  references,
  level: Heading,
  onPlay,
}: {
  references: readonly ScriptureReadingView[];
  /** `h4` under a chapter's heading, `h3` in a list that has none, so the outline stays whole. */
  level: 'h3' | 'h4';
  onPlay: (ms: number) => void;
}) {
  return (
    <ol className={styles.references}>
      {references.map((reference) => {
        const citation = formatCitation(reference);
        const anchorMs = reference.anchorMs;
        return (
          <li className={styles.reference} key={placedCitationKey(reference, anchorMs)}>
            <div className={styles.referenceHead}>
              <Heading className={styles.citation}>{citation}</Heading>
              {anchorMs === null ? null : (
                <button
                  className={styles.moment}
                  type="button"
                  aria-label={`Play from ${formatTimecode(anchorMs)}, where ${citation} is cited`}
                  onClick={() => onPlay(anchorMs)}
                >
                  <span aria-hidden="true">▶</span>
                  <time dateTime={`PT${Math.round(anchorMs / 1000)}S`}>
                    {formatTimecode(anchorMs)}
                  </time>
                </button>
              )}
            </div>
            {reference.passage === null ? (
              <p className={styles.quiet}>The passage could not be loaded.</p>
            ) : (
              <p className={styles.passage}>{reference.passage}</p>
            )}
          </li>
        );
      })}
    </ol>
  );
}
