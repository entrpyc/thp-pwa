import {
  checkAnchorMs,
  checkCitation,
  citationKey,
  formatCitation,
  type ProposedCitation,
  type ScriptureCitation,
} from '@thp/shared';
import type { TranscriptLine } from './generate/generator';
import {
  EVIDENCE_WINDOW_LINES,
  MIN_EVIDENCE_LENGTH,
  indexTranscript,
  normalise,
  resolveProposedCitations,
} from './scripture-draft';

/**
 * **What became of each thing the model proposed, and why** — the reading half of
 * `cli/measure-scripture.ts`.
 *
 * `resolveProposedCitations` answers with three counts, which is what a job row needs. A person
 * deciding whether the prompt or the evidence check is at fault needs the proposals themselves:
 * which one was dropped, on which rule, and — for the ones the transcript "did not bear out" —
 * whether the words were in the transcript after all, a few lines from where the model pointed.
 * That last question is the one that says whether the two-line window or the verbatim rule is
 * throwing real citations away.
 *
 * **It decides nothing.** Every verdict here is the resolver's own, re-derived one proposal at a
 * time; {@link diagnoseProposals} throws if its counts and the resolver's ever disagree, so a
 * change to the rules cannot leave this describing rules that no longer exist.
 *
 * Pure, and beside the resolver rather than inside the CLI, so it can be tested without a database
 * or a provider.
 */

/** Why a proposal the canon accepted was still not kept. */
export type UnsupportedReason =
  /** The model gave no offset, or one that is not a whole non-negative number. */
  | 'no-anchor'
  /** The offset is not the start of any line the model was shown. */
  | 'anchor-not-a-line'
  /** The evidence is shorter than the check accepts. */
  | 'evidence-too-short'
  /** The evidence is not in the anchored line or the lines the window allows after it. */
  | 'evidence-not-in-window';

export interface ProposalOutcome {
  /** The proposal exactly as the model wrote it. */
  readonly proposed: ProposedCitation;
  readonly verdict: 'kept' | 'dropped' | 'unsupported' | 'duplicate';
  /** The passage as a person says it, when the canon accepted it. */
  readonly passage: string | null;
  /** The canon's refusal, for a `dropped` proposal. */
  readonly problem: string | null;
  readonly unsupportedReason: UnsupportedReason | null;
  /**
   * The anchored line and the lines the window allows after it, as the model was shown them — what
   * a person reads to decide whether a kept citation is real. Empty when the anchor is not a line.
   */
  readonly context: readonly TranscriptLine[];
  /** For an anchor that is not a line: the nearest line there is, and how far off it is. */
  readonly nearestLine: { readonly startMs: number; readonly offByMs: number } | null;
  /**
   * For evidence the window did not hold: where in the *whole* transcript those words do occur,
   * as a distance in lines from the anchored line (negative is before it), or `null` when the
   * words occur nowhere — the model paraphrased, or tidied what it copied past recognition.
   * Only computed when the anchor is a line of the whole transcript.
   */
  readonly evidenceFoundLinesAway: number | null;
  /** Whether the evidence occurs anywhere at all in the whole transcript. */
  readonly evidenceInTranscript: boolean | null;
}

export interface ProposalDiagnosis {
  readonly outcomes: readonly ProposalOutcome[];
  readonly proposed: number;
  readonly kept: number;
  readonly dropped: number;
  readonly unsupported: number;
  readonly duplicates: number;
  /** The kept passages' keys, for comparing one run against another. */
  readonly keptKeys: readonly string[];
}

/**
 * Diagnose one call's proposals.
 *
 * `shown` is what the model was shown on this call — the whole transcript for a whole-teaching
 * call, one chapter's lines for a chapter call — and is what the resolver checks against.
 * `whole` is the whole transcript, used only to say where stray evidence actually is.
 */
export function diagnoseProposals(
  proposed: readonly ProposedCitation[],
  shown: readonly TranscriptLine[],
  whole: readonly TranscriptLine[] = shown,
): ProposalDiagnosis {
  const index = indexTranscript(shown);
  const shownAt = firstIndexByOffset(shown);
  const wholeAt = firstIndexByOffset(whole);
  const wholeText = whole.map((line) => normalise(line.text));

  const seen = new Set<string>();
  const outcomes: ProposalOutcome[] = [];

  for (const one of proposed) {
    const checked = checkCitation(one);
    if (!checked.ok) {
      outcomes.push(outcome(one, 'dropped', { problem: checked.problem.message }));
      continue;
    }
    const passage = formatCitation(checked.citation);
    const anchor = checkAnchorMs(one.anchorMs);
    const evidence = normalise(one.evidence ?? '');
    const lineIndex = anchor === null ? undefined : shownAt.get(anchor);
    const context =
      lineIndex === undefined ? [] : shown.slice(lineIndex, lineIndex + EVIDENCE_WINDOW_LINES + 1);

    const reason = unsupportedReason(anchor, index.windowAt(anchor ?? -1), evidence);
    if (reason !== null) {
      const wholeIndex = anchor === null ? undefined : wholeAt.get(anchor);
      const found = evidence.length < MIN_EVIDENCE_LENGTH ? null : findEvidence(wholeText, evidence);
      outcomes.push(
        outcome(one, 'unsupported', {
          passage,
          unsupportedReason: reason,
          context,
          nearestLine: reason === 'anchor-not-a-line' && anchor !== null ? nearest(shown, anchor) : null,
          evidenceInTranscript: evidence.length < MIN_EVIDENCE_LENGTH ? null : found !== null,
          evidenceFoundLinesAway:
            found === null || wholeIndex === undefined ? null : closest(found, wholeIndex) - wholeIndex,
        }),
      );
      continue;
    }

    const key = citationKey(checked.citation);
    if (seen.has(key)) {
      outcomes.push(outcome(one, 'duplicate', { passage, context }));
      continue;
    }
    seen.add(key);
    outcomes.push(outcome(one, 'kept', { passage, context }));
  }

  const count = (verdict: ProposalOutcome['verdict']) =>
    outcomes.filter((one) => one.verdict === verdict).length;
  const diagnosis: ProposalDiagnosis = {
    outcomes,
    proposed: proposed.length,
    kept: count('kept'),
    dropped: count('dropped'),
    unsupported: count('unsupported'),
    duplicates: count('duplicate'),
    keptKeys: [...seen],
  };

  // The resolver is the authority. If this file's reading of the rules has drifted from the
  // rules, every number it printed would be about something production does not do.
  const resolved = resolveProposedCitations(proposed, index);
  if (
    resolved.citations.length !== diagnosis.kept ||
    resolved.dropped !== diagnosis.dropped ||
    resolved.unsupported !== diagnosis.unsupported ||
    resolved.duplicates !== diagnosis.duplicates
  ) {
    throw new Error(
      'scripture-measure.ts disagrees with resolveProposedCitations about what was kept ' +
        `(resolver: ${resolved.citations.length} kept, ${resolved.dropped} dropped, ` +
        `${resolved.unsupported} unsupported, ${resolved.duplicates} duplicates; here: ` +
        `${diagnosis.kept}, ${diagnosis.dropped}, ${diagnosis.unsupported}, ${diagnosis.duplicates}). ` +
        'The rules changed in scripture-draft.ts and this file was not updated with them.',
    );
  }

  return diagnosis;
}

/** The resolver's support check, answering with which part of it failed rather than with a boolean. */
function unsupportedReason(
  anchor: number | null,
  window: string | null,
  evidence: string,
): UnsupportedReason | null {
  if (anchor === null) return 'no-anchor';
  if (window === null) return 'anchor-not-a-line';
  if (evidence.length < MIN_EVIDENCE_LENGTH) return 'evidence-too-short';
  return window.includes(evidence) ? null : 'evidence-not-in-window';
}

function outcome(
  proposed: ProposedCitation,
  verdict: ProposalOutcome['verdict'],
  rest: Partial<Omit<ProposalOutcome, 'proposed' | 'verdict'>>,
): ProposalOutcome {
  return {
    proposed,
    verdict,
    passage: null,
    problem: null,
    unsupportedReason: null,
    context: [],
    nearestLine: null,
    evidenceFoundLinesAway: null,
    evidenceInTranscript: null,
    ...rest,
  };
}

/** Offset to line index, the first line winning a tie — the rule `indexTranscript` uses. */
function firstIndexByOffset(lines: readonly TranscriptLine[]): Map<number, number> {
  const at = new Map<number, number>();
  lines.forEach((line, index) => {
    if (!at.has(line.startMs)) at.set(line.startMs, index);
  });
  return at;
}

function nearest(
  lines: readonly TranscriptLine[],
  anchor: number,
): { startMs: number; offByMs: number } | null {
  let best: { startMs: number; offByMs: number } | null = null;
  for (const line of lines) {
    const offByMs = line.startMs - anchor;
    if (best === null || Math.abs(offByMs) < Math.abs(best.offByMs)) best = { startMs: line.startMs, offByMs };
  }
  return best;
}

/**
 * Every line index at which the evidence begins, reading the transcript as one run of words.
 *
 * Evidence may straddle any number of lines here — this is the unbounded version of the question
 * the window asks with a bound, which is the point of asking it.
 */
function findEvidence(lines: readonly string[], evidence: string): number[] | null {
  const starts: number[] = [];
  let offset = 0;
  const lineStart: number[] = [];
  for (const line of lines) {
    lineStart.push(offset);
    offset += line.length + 1;
  }
  const joined = lines.join(' ');
  let from = 0;
  for (;;) {
    const at = joined.indexOf(evidence, from);
    if (at < 0) break;
    // The line this position falls in: the last line starting at or before it.
    let low = 0;
    let high = lineStart.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if ((lineStart[middle] ?? 0) <= at) low = middle;
      else high = middle - 1;
    }
    starts.push(low);
    from = at + 1;
  }
  return starts.length === 0 ? null : starts;
}

function closest(candidates: readonly number[], to: number): number {
  return candidates.reduce((best, one) => (Math.abs(one - to) < Math.abs(best - to) ? one : best));
}

/** What two runs kept, set against each other by passage. */
export function comparePassages(
  a: readonly string[],
  b: readonly string[],
): { readonly both: string[]; readonly onlyA: string[]; readonly onlyB: string[] } {
  const inA = new Set(a);
  const inB = new Set(b);
  return {
    both: [...inA].filter((key) => inB.has(key)),
    onlyA: [...inA].filter((key) => !inB.has(key)),
    onlyB: [...inB].filter((key) => !inA.has(key)),
  };
}

/** A passage key as a person says it, for a report. */
export function formatKey(key: string): string {
  const match = /^(.+):(\d+):(\d+)-(\d+)$/.exec(key);
  if (match === null) return key;
  const citation: ScriptureCitation = {
    book: match[1] ?? '',
    chapter: Number(match[2]),
    verseStart: Number(match[3]),
    verseEnd: Number(match[4]),
  };
  return formatCitation(citation);
}
