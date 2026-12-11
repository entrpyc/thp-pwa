import { describe, expect, it } from 'vitest';
import {
  comparePlacedCitations,
  findRepeatedCitations,
  formatCitation,
  groupScriptureByChapter,
  placedCitationKey,
  type ChapterView,
  type DraftedCitation,
} from '@thp/shared';

/**
 * **Where a reference is cited, as a value** ([3.7.11](docs/project/prd.md),
 * [3.7.12](docs/project/prd.md)).
 *
 * A passage a teaching returns to is a reference each time, so three questions that used to be
 * asked of the passage alone are now asked of the passage *and its moment*: what order a list
 * comes out in, when two entries are the same reference, and which chapter one belongs under. Each
 * has one answer, declared in `@thp/shared`, and the worker, the approve path, the review form and
 * the member's tab all read it — tested here where the other shared-contract unit tests live.
 */

function placed(
  book: string,
  chapter: number,
  verse: number,
  anchorMs: number | null,
): DraftedCitation {
  return { book, chapter, verseStart: verse, verseEnd: verse, anchorMs };
}

const MINUTE = 60_000;

/** Chapters the way the API derives them: each ends where the next begins. */
function tiling(...starts: readonly number[]): ChapterView[] {
  return starts.map((startMs, index) => ({
    id: `chapter-${index + 1}`,
    position: index + 1,
    startMs,
    endMs: starts[index + 1] ?? startMs + 10 * MINUTE,
    title: `Part ${index + 1}`,
    summary: `The ${index + 1}th part.`,
    editedByAdmin: false,
    question: null,
  }));
}

describe('a list of references sorts into playback order', () => {
  it('orders by the moment each is cited, earliest first, whatever the canon says', () => {
    const list = [
      placed('genesis', 1, 1, 30 * MINUTE),
      placed('revelation', 1, 8, 2 * MINUTE),
      placed('john', 3, 16, 12 * MINUTE),
    ];

    expect([...list].sort(comparePlacedCitations).map(formatCitation)).toEqual([
      'Revelation 1:8',
      'John 3:16',
      'Genesis 1:1',
    ]);
  });

  it('puts the references with no moment after every one that has one', () => {
    const list = [
      placed('genesis', 1, 1, null),
      placed('revelation', 1, 8, 40 * MINUTE),
      // The very start of the teaching is a moment, and is not "no moment".
      placed('john', 3, 16, 0),
    ];

    expect([...list].sort(comparePlacedCitations).map(formatCitation)).toEqual([
      'John 3:16',
      'Revelation 1:8',
      'Genesis 1:1',
    ]);
  });

  it('breaks a tie by the canon, among the unplaced and between two cited at one moment', () => {
    const list = [
      placed('romans', 8, 1, null),
      placed('john', 1, 1, 5000),
      placed('genesis', 1, 1, null),
      placed('genesis', 1, 1, 5000),
    ];
    const sorted = [...list].sort(comparePlacedCitations);

    expect(sorted.map((one) => `${formatCitation(one)}@${one.anchorMs}`)).toEqual([
      'Genesis 1:1@5000',
      'John 1:1@5000',
      'Genesis 1:1@null',
      'Romans 8:1@null',
    ]);
    // Total, so the same list is the same order whichever way it arrived.
    expect([...list].reverse().sort(comparePlacedCitations)).toEqual(sorted);
  });
});

describe('a reference is a passage and the moment it is cited at', () => {
  it('gives the same passage at two moments two keys, so a list can hold both', () => {
    const first = placed('romans', 8, 1, 4000);
    const again = placed('romans', 8, 1, 600_000);

    expect(placedCitationKey(first, first.anchorMs)).not.toBe(placedCitationKey(again, again.anchorMs));
    expect(placedCitationKey(first, first.anchorMs)).toBe(placedCitationKey({ ...first }, 4000));
  });

  it('tells a reference at the very start from one with no moment', () => {
    const passage = placed('romans', 8, 1, null);

    expect(placedCitationKey(passage, 0)).not.toBe(placedCitationKey(passage, null));
  });
});

describe('which entries of a list are in it twice', () => {
  it('does not count the same passage at two different moments', () => {
    expect(
      findRepeatedCitations([
        placed('romans', 8, 1, 4000),
        placed('john', 3, 16, 9000),
        placed('romans', 8, 1, 600_000),
      ]),
    ).toEqual([false, false, false]);
  });

  it('counts the same passage at the same moment, and flags the later one', () => {
    expect(
      findRepeatedCitations([placed('romans', 8, 1, 4000), placed('romans', 8, 1, 4000)]),
    ).toEqual([false, true]);
  });

  it('counts an unplaced copy of a passage the list already holds, whichever came first', () => {
    // Added by hand after the machine placed it: the teaching as a whole already cites it.
    expect(
      findRepeatedCitations([placed('romans', 8, 1, 4000), placed('romans', 8, 1, null)]),
    ).toEqual([false, true]);
    expect(
      findRepeatedCitations([placed('romans', 8, 1, null), placed('romans', 8, 1, 4000)]),
    ).toEqual([false, true]);
    expect(
      findRepeatedCitations([placed('romans', 8, 1, null), placed('romans', 8, 1, null)]),
    ).toEqual([false, true]);
  });

  it('keeps flagging every later copy, and never the first', () => {
    expect(
      findRepeatedCitations([
        placed('romans', 8, 1, 4000),
        placed('romans', 8, 1, 4000),
        placed('romans', 8, 1, 600_000),
        placed('romans', 8, 1, 600_000),
        placed('romans', 8, 1, null),
      ]),
    ).toEqual([false, true, false, true, true]);
  });

  it('reads a row that is not a citation yet as repeating nothing', () => {
    expect(
      findRepeatedCitations([placed('romans', 8, 1, null), null, null, placed('john', 3, 16, null)]),
    ).toEqual([false, false, false, false]);
  });
});

describe('references sit under the chapter they are cited in', () => {
  const chapters = tiling(0, 10 * MINUTE, 20 * MINUTE);

  it('groups in the order the chapters play, and leaves out a chapter that cites nothing', () => {
    const references = [
      placed('romans', 5, 8, 4 * MINUTE),
      placed('john', 6, 63, 22 * MINUTE),
      placed('galatians', 6, 8, 25 * MINUTE),
    ];
    const groups = groupScriptureByChapter(references, chapters);

    expect(groups.map((group) => [group.chapter?.title, group.references.map(formatCitation)])).toEqual([
      ['Part 1', ['Romans 5:8']],
      ['Part 3', ['John 6:63', 'Galatians 6:8']],
    ]);
  });

  it('puts a passage cited in two chapters under both', () => {
    const references = [placed('romans', 8, 1, 1 * MINUTE), placed('romans', 8, 1, 15 * MINUTE)];
    const groups = groupScriptureByChapter(references, chapters);

    expect(groups.map((group) => group.chapter?.position)).toEqual([1, 2]);
    expect(groups.map((group) => group.references)).toEqual([[references[0]], [references[1]]]);
  });

  it('places a reference cited exactly on a boundary in the chapter that starts there', () => {
    const groups = groupScriptureByChapter([placed('john', 3, 16, 10 * MINUTE)], chapters);

    expect(groups).toHaveLength(1);
    expect(groups[0]?.chapter?.position).toBe(2);
  });

  it('gathers the references that belong to no chapter into one group at the end', () => {
    const references = [
      placed('romans', 5, 8, 4 * MINUTE),
      // Past the end of the last chapter: placed, and in none of them.
      placed('john', 6, 63, 45 * MINUTE),
      placed('psalm', 23, 1, null),
    ];
    const groups = groupScriptureByChapter(references, chapters);

    expect(groups.map((group) => group.chapter?.position ?? null)).toEqual([1, null]);
    expect(groups[1]?.references.map(formatCitation)).toEqual(['John 6:63', 'Psalm 23:1']);
  });

  it('answers one group with no chapter for a teaching that has none', () => {
    const references = [placed('romans', 5, 8, 4 * MINUTE), placed('psalms', 23, 1, null)];

    expect(groupScriptureByChapter(references, [])).toEqual([{ chapter: null, references }]);
  });

  it('answers no groups for a teaching with no references', () => {
    expect(groupScriptureByChapter([], chapters)).toEqual([]);
  });

  it('reads the chapters in playback order however they were handed over', () => {
    const references = [placed('romans', 5, 8, 4 * MINUTE), placed('john', 6, 63, 22 * MINUTE)];
    const groups = groupScriptureByChapter(references, [...chapters].reverse());

    expect(groups.map((group) => group.chapter?.position)).toEqual([1, 3]);
  });

  it('drops nothing and shows nothing twice', () => {
    const references = [
      placed('romans', 5, 8, 4 * MINUTE),
      placed('romans', 5, 8, 14 * MINUTE),
      placed('john', 6, 63, 22 * MINUTE),
      placed('john', 6, 63, 90 * MINUTE),
      placed('psalm', 23, 1, null),
    ];
    const grouped = groupScriptureByChapter(references, chapters).flatMap((group) => group.references);

    expect(grouped).toHaveLength(references.length);
    expect(new Set(grouped).size).toBe(references.length);
  });
});
