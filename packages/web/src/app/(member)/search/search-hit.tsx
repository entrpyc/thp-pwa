'use client';

import {
  WORDS_MATCH_LABEL,
  meaningLabel,
  splitMarkedPassage,
  type SearchHit,
} from '@thp/shared';
import styles from './search.module.css';

/**
 * **One search result's content** ([3.10.6](docs/project/prd.md)) — what the library's results
 * page and the search box on a teaching's page ([3.10.12](docs/project/prd.md)) both print: the
 * kind, the teaching, the passage in its context with the matched terms bold, and how it matched.
 *
 * Only the content: what wraps it — a link to the page, a button that plays from the moment — is
 * the caller's, because the two surfaces send a press to different places. Inside one teaching the
 * teaching's own title and date are the heading above the box, so `showTeaching` leaves them out.
 */

const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

function formatDay(iso: string): string {
  const parsed = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? iso : DAY.format(parsed);
}

const KIND_LABEL: Record<SearchHit['kind'], string> = {
  segment: 'Recording',
  chapter: 'Chapter',
  note: 'Note',
  summary: 'Summary',
  recording: 'Teaching',
};

/**
 * The same, on a teaching's own page, where "Recording" would read as the whole of it: a passage
 * is named as the content-type control names it, the transcript.
 */
const KIND_LABEL_IN_TEACHING: Record<SearchHit['kind'], string> = { ...KIND_LABEL, segment: 'Transcript' };

/** One row's content, the same inside a chapter's link, a recording's, and a play control. */
export function HitBody({
  hit,
  showTeaching = true,
}: {
  hit: SearchHit;
  /** The teaching's title and date; left out where the page is that teaching. */
  showTeaching?: boolean;
}) {
  const { recording } = hit;
  const meta = [recording.series?.title ?? null, formatDay(recording.recordedAt)]
    .filter((part): part is string => part !== null)
    .join(' · ');
  const labels: string[] = [];
  if (hit.matchedBy.includes('meaning') && hit.similarity !== null) labels.push(meaningLabel(hit.similarity));
  if (hit.matchedBy.includes('words')) labels.push(WORDS_MATCH_LABEL);
  return (
    <>
      <span className={styles.hitHead} data-has-time={hit.startMs === null ? undefined : ''}>
        <span className={styles.hitKind}>{(showTeaching ? KIND_LABEL : KIND_LABEL_IN_TEACHING)[hit.kind]}</span>
      </span>
      {showTeaching ? (
        <>
          <span className={styles.hitTitle}>{recording.title}</span>
          <span className={styles.hitMeta}>{meta}</span>
        </>
      ) : null}
      <span className={styles.passage}>
        {hit.before === null ? null : <span className={styles.context}>{hit.before} </span>}
        <span className={styles.match}>
          {splitMarkedPassage(hit.passageMarked).map((run, index) =>
            run.matched ? (
              <strong key={index} className={styles.term}>
                {run.text}
              </strong>
            ) : (
              <span key={index}>{run.text}</span>
            ),
          )}
        </span>
        {hit.after === null ? null : <span className={styles.context}> {hit.after}</span>}
      </span>
      {labels.length > 0 ? (
        <span className={styles.matchLabels} data-testid="match-labels">
          {labels.map((label) => (
            <span key={label} className={styles.matchLabel}>
              {label}
            </span>
          ))}
        </span>
      ) : null}
    </>
  );
}

/** The raw numbers, for an operator. Drawn only when the payload says the actor may see them. */
export function Scores({ hit }: { hit: SearchHit }) {
  const { scores } = hit;
  const fixed = (value: number | null, places: number) => (value === null ? '—' : value.toFixed(places));
  return (
    <details className={styles.scores} data-testid="scores">
      <summary className={styles.scoresSummary}>Scores</summary>
      <dl className={styles.scoresList}>
        <dt>Vector rank</dt>
        <dd>{scores.vectorRank ?? '—'}</dd>
        <dt>Text rank</dt>
        <dd>{scores.textRank ?? '—'}</dd>
        <dt>Similarity</dt>
        <dd>{fixed(scores.similarity, 3)}</dd>
        <dt>Fused score</dt>
        <dd>{fixed(scores.score, 5)}</dd>
      </dl>
    </details>
  );
}
