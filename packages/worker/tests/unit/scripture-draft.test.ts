import { describe, expect, it } from 'vitest';
import { formatCitation } from '@thp/shared';
import {
  indexTranscript,
  readProposedCitations,
  resolveChapteredCitations,
  resolveProposedCitations,
} from '../../src/scripture-draft';

/**
 * **What the machine proposed, turned into what an admin reviews** (Task 1.3).
 *
 * The two things that happen between a model's answer and a draft: what cannot be a citation is
 * dropped and counted, and what is the same citation twice becomes one. Both exist so the review is
 * spent on judgement rather than on deleting things that cannot exist.
 */

describe('a proposal that cannot be a citation is dropped, and counted', () => {
  // 1.3.3 — the count is what makes a prompt going wrong visible, rather than drafts quietly
  // getting shorter.
  it('drops a book outside the canon and records that it did', () => {
    const draft = resolveProposedCitations([
      { book: 'Romans', chapter: 8, verseStart: 1, verseEnd: 4 },
      { book: 'Hezekiah', chapter: 3, verseStart: 1, verseEnd: 2 },
      { book: 'The Gospel of Thomas', chapter: 1, verseStart: 1, verseEnd: 1 },
    ]);

    expect(draft.citations.map(formatCitation)).toEqual(['Romans 8:1–4']);
    expect(draft.dropped).toBe(2);
  });

  it('drops numbers the book does not have, and counts them the same way', () => {
    const draft = resolveProposedCitations([
      { book: 'Romans', chapter: 51, verseStart: 1, verseEnd: 1 },
      { book: 'John', chapter: 3, verseStart: 1, verseEnd: 99 },
      { book: 'John', chapter: 3, verseStart: 20, verseEnd: 16 },
      { book: 'John', chapter: 3, verseStart: 16, verseEnd: 16 },
    ]);

    expect(draft.citations.map(formatCitation)).toEqual(['John 3:16']);
    expect(draft.dropped).toBe(3);
  });

  it('drops nothing and counts nothing when every proposal is real', () => {
    const draft = resolveProposedCitations([{ book: 'John', chapter: 3, verseStart: 16, verseEnd: 16 }]);

    expect(draft.dropped).toBe(0);
    expect(draft.duplicates).toBe(0);
    expect(draft.citations).toHaveLength(1);
  });
});

// 1.3.4 — the same passage proposed twice is one entry, so an admin is not asked to delete a
// repeat the machine made.
describe('the same passage twice collapses to one entry', () => {
  it('keeps one entry however the duplicate was spelled', () => {
    const draft = resolveProposedCitations([
      { book: 'Romans', chapter: 8, verseStart: 1, verseEnd: 4 },
      { book: 'romans', chapter: 8, verseStart: 1, verseEnd: 4 },
      { book: 'ROMANS', chapter: 8, verseStart: 1, verseEnd: 4 },
    ]);

    expect(draft.citations.map(formatCitation)).toEqual(['Romans 8:1–4']);
    expect(draft.duplicates).toBe(2);
  });

  it('does not collapse two different ranges in the same chapter', () => {
    const draft = resolveProposedCitations([
      { book: 'Romans', chapter: 8, verseStart: 1, verseEnd: 4 },
      { book: 'Romans', chapter: 8, verseStart: 1, verseEnd: 5 },
    ]);

    expect(draft.citations).toHaveLength(2);
    expect(draft.duplicates).toBe(0);
  });

  it('reads a whole chapter and its full verse range as the same passage', () => {
    const draft = resolveProposedCitations([
      { book: 'Psalm', chapter: 23 },
      { book: 'Psalm', chapter: 23, verseStart: 1, verseEnd: 6 },
    ]);

    expect(draft.citations.map(formatCitation)).toEqual(['Psalm 23']);
    expect(draft.duplicates).toBe(1);
  });
});

/**
 * **A passage the speaker never cited is not a citation of this teaching.** The model is asked to
 * prove every entry by pointing at the line and copying the words; here the proof is checked against
 * the transcript, and an entry without it is dropped and counted as unsupported — apart from the
 * canon failures, because it names a different way the prompt can go wrong.
 */
describe('a proposal the transcript does not bear out is dropped, and counted apart', () => {
  const transcript = indexTranscript([
    { startMs: 0, text: 'Good morning, and welcome.' },
    { startMs: 4000, text: 'Turn with me to Romans,' },
    { startMs: 8000, text: 'chapter eight, verses one to four.' },
    { startMs: 12_000, text: 'Jesus said it plainly in John 3:16.' },
  ]);

  it('keeps an entry anchored to a line whose words it copied', () => {
    const draft = resolveProposedCitations(
      [{ book: 'John', chapter: 3, verseStart: 16, verseEnd: 16, anchorMs: 12_000, evidence: 'in John 3:16' }],
      transcript,
    );

    expect(draft.citations).toEqual([
      { book: 'john', chapter: 3, verseStart: 16, verseEnd: 16, anchorMs: 12_000 },
    ]);
    expect(draft.unsupported).toBe(0);
  });

  it('drops an entry with no anchor, however real the passage', () => {
    const draft = resolveProposedCitations(
      [{ book: 'Psalm', chapter: 23, evidence: 'Good morning' }],
      transcript,
    );

    expect(draft.citations).toEqual([]);
    expect(draft.unsupported).toBe(1);
    expect(draft.dropped).toBe(0);
  });

  it('drops an anchor that is not the offset of a line', () => {
    const draft = resolveProposedCitations(
      [{ book: 'John', chapter: 3, verseStart: 16, verseEnd: 16, anchorMs: 12_001, evidence: 'John 3:16' }],
      transcript,
    );

    expect(draft.citations).toEqual([]);
    expect(draft.unsupported).toBe(1);
  });

  it('drops evidence that is not said at the anchored line', () => {
    const draft = resolveProposedCitations(
      [
        { book: 'Isaiah', chapter: 53, anchorMs: 4000, evidence: 'he was wounded for our transgressions' },
        // Said in the transcript, but three lines on from where the anchor points.
        { book: 'John', chapter: 3, verseStart: 16, verseEnd: 16, anchorMs: 0, evidence: 'John 3:16' },
        // Too short to prove anything.
        { book: 'Romans', chapter: 8, anchorMs: 4000, evidence: 'to' },
        { book: 'Romans', chapter: 8, anchorMs: 4000, evidence: '' },
        { book: 'Romans', chapter: 8, anchorMs: 4000 },
      ],
      transcript,
    );

    expect(draft.citations).toEqual([]);
    expect(draft.unsupported).toBe(5);
  });

  it('lets the evidence run into the next two lines, as a reference spoken across a break does', () => {
    const draft = resolveProposedCitations(
      [
        {
          book: 'Romans',
          chapter: 8,
          verseStart: 1,
          verseEnd: 4,
          anchorMs: 4000,
          evidence: 'Romans, chapter eight, verses one to four',
        },
      ],
      transcript,
    );

    expect(draft.citations.map(formatCitation)).toEqual(['Romans 8:1–4']);
  });

  it('compares words rather than punctuation or case', () => {
    const draft = resolveProposedCitations(
      [{ book: 'John', chapter: 3, verseStart: 16, verseEnd: 16, anchorMs: 12_000, evidence: 'JOHN 3 16' }],
      transcript,
    );

    expect(draft.citations).toHaveLength(1);
  });

  it('counts a canon failure as dropped rather than unsupported, whatever its anchor', () => {
    const draft = resolveProposedCitations(
      [{ book: 'Hezekiah', chapter: 2, anchorMs: 0, evidence: 'Good morning' }],
      transcript,
    );

    expect(draft.dropped).toBe(1);
    expect(draft.unsupported).toBe(0);
  });

  it('skips the check when no transcript is given, so the canon question can be asked alone', () => {
    const draft = resolveProposedCitations([{ book: 'Psalm', chapter: 23 }]);

    expect(draft.citations).toHaveLength(1);
    expect(draft.unsupported).toBe(0);
  });
});

// 3.7.12 — the order the passages are cited in, which is the order a member meets them.
describe('the list an admin opens is in playback order', () => {
  const transcript = indexTranscript([
    { startMs: 0, text: 'We begin in Revelation 1:8 this morning.' },
    { startMs: 5000, text: 'Then back to Genesis 1:1, and to John 1:1 beside it.' },
    { startMs: 10_000, text: 'And we close in Psalm 23.' },
  ]);

  it('orders the survivors by where each is cited rather than by what the model proposed', () => {
    const draft = resolveProposedCitations(
      [
        { book: 'Psalm', chapter: 23, anchorMs: 10_000, evidence: 'Psalm 23' },
        { book: 'Genesis', chapter: 1, verseStart: 1, verseEnd: 1, anchorMs: 5000, evidence: 'Genesis 1:1' },
        { book: 'Revelation', chapter: 1, verseStart: 8, verseEnd: 8, anchorMs: 0, evidence: 'Revelation 1:8' },
      ],
      transcript,
    );

    expect(draft.citations.map(formatCitation)).toEqual(['Revelation 1:8', 'Genesis 1:1', 'Psalm 23']);
  });

  it('orders two passages cited on the same line by the canon, so the order is the same twice', () => {
    const proposed = [
      { book: 'John', chapter: 1, verseStart: 1, verseEnd: 1, anchorMs: 5000, evidence: 'John 1:1' },
      { book: 'Genesis', chapter: 1, verseStart: 1, verseEnd: 1, anchorMs: 5000, evidence: 'Genesis 1:1' },
    ];

    expect(resolveProposedCitations(proposed, transcript).citations.map(formatCitation)).toEqual([
      'Genesis 1:1',
      'John 1:1',
    ]);
    expect(
      resolveProposedCitations([...proposed].reverse(), transcript).citations.map(formatCitation),
    ).toEqual(['Genesis 1:1', 'John 1:1']);
  });

  it('falls back to the canon when nothing is placed, as when the canon question is asked alone', () => {
    const draft = resolveProposedCitations([
      { book: 'Revelation', chapter: 1, verseStart: 8, verseEnd: 8 },
      { book: 'Genesis', chapter: 1, verseStart: 1, verseEnd: 1 },
      { book: 'John', chapter: 1, verseStart: 1, verseEnd: 1 },
    ]);

    expect(draft.citations.map(formatCitation)).toEqual([
      'Genesis 1:1',
      'John 1:1',
      'Revelation 1:8',
    ]);
  });
});

/**
 * **A teaching asked about chapter by chapter** (3.7.11). Each chapter's answer is checked against
 * the lines that chapter was shown, and "the same passage twice" is a question about one chapter.
 */
describe('a teaching resolved chapter by chapter', () => {
  const first = [
    { startMs: 0, text: 'Good morning, and welcome.' },
    { startMs: 4000, text: 'Turn with me to Romans 8:1.' },
    { startMs: 8000, text: 'There is therefore now no condemnation.' },
  ];
  const second = [
    { startMs: 600_000, text: 'Remember where we started, in Romans 8:1.' },
    { startMs: 604_000, text: 'And hear John 3:16 beside it.' },
  ];
  const romans = { book: 'Romans', chapter: 8, verseStart: 1, verseEnd: 1 };

  it('keeps a passage cited in two chapters in both, each with its own anchor', () => {
    const draft = resolveChapteredCitations([
      { lines: first, proposed: [{ ...romans, anchorMs: 4000, evidence: 'Romans 8:1' }] },
      {
        lines: second,
        proposed: [
          { book: 'John', chapter: 3, verseStart: 16, verseEnd: 16, anchorMs: 604_000, evidence: 'John 3:16' },
          { ...romans, anchorMs: 600_000, evidence: 'in Romans 8:1' },
        ],
      },
    ]);

    expect(draft.citations).toEqual([
      { book: 'romans', chapter: 8, verseStart: 1, verseEnd: 1, anchorMs: 4000 },
      { book: 'romans', chapter: 8, verseStart: 1, verseEnd: 1, anchorMs: 600_000 },
      { book: 'john', chapter: 3, verseStart: 16, verseEnd: 16, anchorMs: 604_000 },
    ]);
    expect(draft.duplicates).toBe(0);
  });

  it('still collapses the same passage proposed twice inside one chapter', () => {
    const draft = resolveChapteredCitations([
      {
        lines: first,
        proposed: [
          { ...romans, anchorMs: 4000, evidence: 'Romans 8:1' },
          { ...romans, anchorMs: 8000, evidence: 'no condemnation' },
        ],
      },
    ]);

    expect(draft.citations).toEqual([
      { book: 'romans', chapter: 8, verseStart: 1, verseEnd: 1, anchorMs: 4000 },
    ]);
    expect(draft.duplicates).toBe(1);
  });

  it('refuses an anchor that is a line of another chapter, however true the words', () => {
    const draft = resolveChapteredCitations([
      { lines: first, proposed: [] },
      // The second chapter's call was never shown the first chapter's lines, so an anchor there is
      // one the model made up — and a passage must be placed in the chapter it was found in.
      { lines: second, proposed: [{ ...romans, anchorMs: 4000, evidence: 'Romans 8:1' }] },
    ]);

    expect(draft.citations).toEqual([]);
    expect(draft.unsupported).toBe(1);
  });

  it('sums what every chapter dropped, so the run is counted as one', () => {
    const draft = resolveChapteredCitations([
      {
        lines: first,
        proposed: [
          { book: 'Hezekiah', chapter: 3, anchorMs: 4000, evidence: 'Romans 8:1' },
          { ...romans, anchorMs: 4000, evidence: 'Romans 8:1' },
          { ...romans, anchorMs: 4000, evidence: 'Romans 8:1' },
        ],
      },
      {
        lines: second,
        proposed: [
          { book: 'Romans', chapter: 51, anchorMs: 600_000, evidence: 'Romans 8:1' },
          { book: 'Psalm', chapter: 23, anchorMs: 604_000, evidence: 'The Lord is my shepherd' },
          { book: 'John', chapter: 3, verseStart: 16, verseEnd: 16, evidence: 'John 3:16' },
        ],
      },
    ]);

    expect(draft.citations.map(formatCitation)).toEqual(['Romans 8:1']);
    expect(draft).toMatchObject({ dropped: 2, unsupported: 2, duplicates: 1 });
  });

  it('answers an empty draft for a teaching with no chapters to ask about', () => {
    expect(resolveChapteredCitations([])).toEqual({
      citations: [],
      dropped: 0,
      unsupported: 0,
      duplicates: 0,
    });
  });
});

describe('what the port handed over is read without being trusted', () => {
  it('reads entries missing a book or a chapter as proposals that will be dropped', () => {
    const proposed = readProposedCitations([
      { chapter: 8, verseStart: 1, verseEnd: 4 },
      { book: 'Romans', verseStart: 1 },
      { book: 'Romans', chapter: '8' },
      null,
      { book: 'Romans', chapter: 8, verseStart: 1, verseEnd: 4 },
    ]);

    expect(proposed).toHaveLength(5);
    const draft = resolveProposedCitations(proposed);
    expect(draft.citations.map(formatCitation)).toEqual(['Romans 8:1–4']);
    expect(draft.dropped).toBe(4);
  });

  it('reads anything that is not a list as no proposals at all', () => {
    expect(readProposedCitations('Romans 8:1-4')).toEqual([]);
    expect(readProposedCitations(undefined)).toEqual([]);
  });
});
