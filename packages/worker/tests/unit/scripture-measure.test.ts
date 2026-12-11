import { describe, expect, it } from 'vitest';
import { comparePassages, diagnoseProposals, formatKey } from '../../src/scripture-measure';

/**
 * **What became of each proposal, and why** — the reading half of `npm run measure:scripture`.
 *
 * The measurement's numbers are only worth reading if each verdict is the resolver's own and each
 * reason names the rule that actually failed, so those two things are what is checked here.
 */

const lines = [
  { startMs: 0, text: 'Good morning, everybody.' },
  { startMs: 4000, text: 'Turn with me to Romans' },
  { startMs: 7000, text: 'chapter eight, verse one.' },
  { startMs: 11000, text: 'There is therefore now no condemnation.' },
  { startMs: 15000, text: 'We will come back to that.' },
  { startMs: 19000, text: 'Later on, John three sixteen says God so loved the world.' },
];

describe('every proposal gets the verdict the resolver gives it', () => {
  it('names kept, dropped, unsupported and duplicate, one proposal each', () => {
    const diagnosis = diagnoseProposals(
      [
        { book: 'Romans', chapter: 8, verseStart: 1, verseEnd: 1, anchorMs: 4000, evidence: 'Romans chapter eight' },
        { book: 'Hezekiah', chapter: 3, anchorMs: 4000, evidence: 'Turn with me' },
        { book: 'John', chapter: 3, verseStart: 16, verseEnd: 16, anchorMs: 0, evidence: 'John three sixteen' },
        { book: 'romans', chapter: 8, verseStart: 1, verseEnd: 1, anchorMs: 7000, evidence: 'chapter eight, verse one' },
      ],
      lines,
    );

    expect(diagnosis.outcomes.map((one) => one.verdict)).toEqual(['kept', 'dropped', 'unsupported', 'duplicate']);
    expect(diagnosis).toMatchObject({ proposed: 4, kept: 1, dropped: 1, unsupported: 1, duplicates: 1 });
    expect(diagnosis.outcomes[0]?.passage).toBe('Romans 8:1');
    expect(diagnosis.outcomes[1]?.problem).toMatch(/Hezekiah/);
    // The lines a person reads to check a kept citation: the anchored one and the window after it.
    expect(diagnosis.outcomes[0]?.context.map((line) => line.startMs)).toEqual([4000, 7000, 11000]);
  });
});

describe('an unsupported proposal says which rule failed', () => {
  const reasonOf = (proposal: Parameters<typeof diagnoseProposals>[0][number]) =>
    diagnoseProposals([proposal], lines).outcomes[0];

  it('no anchor', () => {
    expect(reasonOf({ book: 'John', chapter: 3, evidence: 'John three sixteen' })?.unsupportedReason).toBe('no-anchor');
  });

  it('an anchor that is not a line, with the nearest line beside it', () => {
    const one = reasonOf({ book: 'John', chapter: 3, anchorMs: 19500, evidence: 'John three sixteen' });
    expect(one?.unsupportedReason).toBe('anchor-not-a-line');
    expect(one?.nearestLine).toEqual({ startMs: 19000, offByMs: -500 });
  });

  it('evidence too short to prove anything', () => {
    expect(reasonOf({ book: 'John', chapter: 3, anchorMs: 19000, evidence: '3' })?.unsupportedReason).toBe(
      'evidence-too-short',
    );
  });

  it('evidence that is in the transcript, but further from the anchor than the window reaches', () => {
    const one = reasonOf({ book: 'John', chapter: 3, verseStart: 16, verseEnd: 16, anchorMs: 4000, evidence: 'John three sixteen' });
    expect(one?.unsupportedReason).toBe('evidence-not-in-window');
    expect(one?.evidenceInTranscript).toBe(true);
    expect(one?.evidenceFoundLinesAway).toBe(4);
  });

  it('evidence the speaker never said', () => {
    const one = reasonOf({ book: 'John', chapter: 3, anchorMs: 19000, evidence: 'for God so loved the whole world' });
    expect(one?.unsupportedReason).toBe('evidence-not-in-window');
    expect(one?.evidenceInTranscript).toBe(false);
    expect(one?.evidenceFoundLinesAway).toBeNull();
  });
});

describe('a chapter call is checked against the chapter, and located in the teaching', () => {
  it('refuses an anchor outside the lines the model was shown, and still finds the words', () => {
    const chapter = lines.slice(0, 3);
    const one = diagnoseProposals(
      [{ book: 'John', chapter: 3, verseStart: 16, verseEnd: 16, anchorMs: 19000, evidence: 'John three sixteen' }],
      chapter,
      lines,
    ).outcomes[0];

    expect(one?.unsupportedReason).toBe('anchor-not-a-line');
    expect(one?.evidenceInTranscript).toBe(true);
    expect(one?.evidenceFoundLinesAway).toBe(0);
  });
});

describe('two runs set against each other', () => {
  it('splits passages into both, only the first and only the second', () => {
    expect(comparePassages(['romans:8:1-1', 'john:3:16-16'], ['john:3:16-16', 'psalms:23:1-6'])).toEqual({
      both: ['john:3:16-16'],
      onlyA: ['romans:8:1-1'],
      onlyB: ['psalms:23:1-6'],
    });
  });

  it('says a key the way a person says the passage', () => {
    const [kept] = diagnoseProposals(
      [{ book: 'Romans', chapter: 8, verseStart: 1, verseEnd: 4, anchorMs: 4000, evidence: 'Romans' }],
      lines,
    ).keptKeys;
    expect(formatKey(kept ?? '')).toBe('Romans 8:1–4');
  });
});
