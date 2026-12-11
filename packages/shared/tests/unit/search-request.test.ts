import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SEARCH_CONTROLS,
  DEFAULT_SEARCH_REQUEST,
  RECORDING_SEARCH_KINDS,
  MEANING_LABELS,
  SEARCHABLE_KINDS,
  SEARCH_BLEND_STOPS,
  SEARCH_DEFAULT_BLEND,
  SEARCH_DEFAULT_PER_TEACHING,
  SEARCH_MARK_END,
  SEARCH_MARK_START,
  SEARCH_PAGE_SIZE,
  SEARCH_RESULT_LIMIT,
  SIMILARITY_GOOD_MATCH,
  SIMILARITY_STRONG_MATCH,
  meaningLabel,
  readSearchControls,
  defaultRecordingSearchRequest,
  readSearchRequest,
  searchPagePath,
  searchPath,
  splitMarkedPassage,
} from '../../src/search';

/**
 * **A search's address, read and written** ([3.10](docs/project/prd.md)): every control has a
 * default that is left out of the address, a spelling the reader accepts, and a spelling it
 * refuses with a sentence rather than ignores.
 */

function read(query: string) {
  return readSearchRequest(new URLSearchParams(query));
}

function accepted(query: string) {
  const check = read(query);
  if (!check.ok) throw new Error(`refused: ${check.problem}`);
  return check.request;
}

describe('the query', () => {
  it('is trimmed and its whitespace collapsed, and an empty one is refused before anything is spent', () => {
    expect(accepted('q=%20the%20%20vine%20').query).toBe('the vine');
    expect(read('q=%20%20')).toMatchObject({ ok: false, problem: 'Type something to search for.' });
    expect(read('')).toMatchObject({ ok: false });
  });

  it('is at most the length limit', () => {
    expect(read(`q=${'a'.repeat(201)}`)).toMatchObject({ ok: false });
    expect(accepted(`q=${'a'.repeat(200)}`).query).toHaveLength(200);
  });

  it('defaults every control when the address names none', () => {
    expect(accepted('q=vine')).toEqual({ ...DEFAULT_SEARCH_REQUEST, query: 'vine' });
    expect(DEFAULT_SEARCH_REQUEST).toEqual({
      kinds: SEARCHABLE_KINDS,
      blend: SEARCH_DEFAULT_BLEND,
      perTeaching: SEARCH_DEFAULT_PER_TEACHING,
      offset: 0,
      recordingId: null,
    });
  });
});

describe('content type', () => {
  it('reads a subset in the canonical order, deduplicated', () => {
    expect(accepted('q=vine&kinds=note,chapter,note').kinds).toEqual(['chapter', 'note']);
  });

  it('treats nothing ticked, and everything ticked, as every kind', () => {
    expect(accepted('q=vine&kinds=').kinds).toEqual(SEARCHABLE_KINDS);
    expect(accepted(`q=vine&kinds=${SEARCHABLE_KINDS.join(',')}`).kinds).toEqual(SEARCHABLE_KINDS);
  });

  it('refuses a kind a search does not know', () => {
    expect(read('q=vine&kinds=chapter,series')).toMatchObject({
      ok: false,
      problem: 'The content types are not ones a search knows.',
    });
    expect(read('q=vine&kinds=everything')).toMatchObject({ ok: false });
  });
});

describe('the controls without words', () => {
  it('are read on their own, so a member may set them before typing', () => {
    const check = readSearchControls(new URLSearchParams('kinds=note&mix=1'));
    expect(check).toMatchObject({ ok: true, controls: { kinds: ['note'], blend: 1 } });
    expect(readSearchControls(new URLSearchParams(''))).toMatchObject({
      ok: true,
      controls: DEFAULT_SEARCH_CONTROLS,
    });
  });

  it('are still refused when one cannot be read', () => {
    expect(readSearchControls(new URLSearchParams('kinds=sermon'))).toMatchObject({ ok: false });
    expect(readSearchControls(new URLSearchParams('mix=0.6'))).toMatchObject({ ok: false });
  });
});

describe('the words/meaning choice', () => {
  it('accepts each of the five stops', () => {
    for (const stop of SEARCH_BLEND_STOPS) {
      expect(accepted(`q=vine&mix=${stop}`).blend).toBe(stop);
    }
    expect(SEARCH_BLEND_STOPS).toEqual([0, 0.25, 0.5, 0.75, 1]);
  });

  it('refuses a value between stops, or one that is not a number', () => {
    expect(read('q=vine&mix=0.6')).toMatchObject({ ok: false });
    expect(read('q=vine&mix=meaning')).toMatchObject({ ok: false });
    expect(read('q=vine&mix=2')).toMatchObject({ ok: false });
  });
});

describe('per teaching', () => {
  it('reads one, three and all', () => {
    expect(accepted('q=vine&per=1').perTeaching).toBe(1);
    expect(accepted('q=vine&per=3').perTeaching).toBe(3);
    expect(accepted('q=vine&per=all').perTeaching).toBeNull();
  });

  it('refuses anything else', () => {
    expect(read('q=vine&per=2')).toMatchObject({ ok: false });
    expect(read('q=vine&per=every')).toMatchObject({ ok: false });
  });
});

describe('the page offset', () => {
  it('reads a multiple of the page size under the result limit', () => {
    expect(accepted('q=vine&offset=10').offset).toBe(10);
    expect(accepted(`q=vine&offset=${SEARCH_RESULT_LIMIT - SEARCH_PAGE_SIZE}`).offset).toBe(40);
    expect(accepted('q=vine&offset=0').offset).toBe(0);
  });

  it('refuses a negative, fractional, off-page or out-of-reach offset', () => {
    expect(read('q=vine&offset=-10')).toMatchObject({ ok: false });
    expect(read('q=vine&offset=5')).toMatchObject({ ok: false });
    expect(read('q=vine&offset=2.5')).toMatchObject({ ok: false });
    expect(read(`q=vine&offset=${SEARCH_RESULT_LIMIT}`)).toMatchObject({ ok: false });
    expect(read('q=vine&offset=ten')).toMatchObject({ ok: false });
  });
});

describe('writing the address', () => {
  it('leaves every default out, so a link says only what the member changed', () => {
    expect(searchPagePath({ query: 'the vine' })).toBe('/search?q=the+vine');
    expect(searchPagePath({ query: 'vine', ...DEFAULT_SEARCH_REQUEST })).toBe('/search?q=vine');
    expect(searchPath({ query: 'vine' })).toBe('/search?q=vine');
  });

  it('leaves an empty query out, so the controls alone are an address', () => {
    expect(searchPagePath({ query: '' })).toBe('/search');
    expect(searchPagePath({ query: '', kinds: ['note'], blend: 0 })).toBe('/search?kinds=note&mix=0');
    const back = readSearchControls(new URLSearchParams('kinds=note&mix=0'));
    expect(back).toMatchObject({ ok: true, controls: { kinds: ['note'], blend: 0 } });
  });

  it('writes a changed control in the spelling the reader accepts', () => {
    const address = searchPagePath({
      query: 'vine',
      kinds: ['note', 'chapter'],
      blend: 1,
      perTeaching: null,
      offset: 20,
    });
    expect(address).toBe('/search?q=vine&kinds=chapter%2Cnote&mix=1&per=all&offset=20');
    const back = accepted(address.slice('/search?'.length));
    expect(back).toEqual({
      query: 'vine',
      kinds: ['chapter', 'note'],
      blend: 1,
      perTeaching: null,
      offset: 20,
      recordingId: null,
    });
    expect(searchPagePath({ query: 'vine', perTeaching: 1 })).toBe('/search?q=vine&per=1');
  });
});

describe('inside one teaching (3.10.12)', () => {
  const RECORDING = '0b0e9a3c-6a51-4c2e-9d1f-2f7a8c4e1b55';

  it('reads the teaching as a UUID, and lower-cases it so one teaching is one cache key', () => {
    expect(accepted(`q=vine&recording=${RECORDING}`).recordingId).toBe(RECORDING);
    expect(accepted(`q=vine&recording=${RECORDING.toUpperCase()}`).recordingId).toBe(RECORDING);
    expect(accepted('q=vine&recording=').recordingId).toBeNull();
    expect(accepted('q=vine').recordingId).toBeNull();
  });

  it('refuses a teaching that is not a UUID rather than searching the library under its name', () => {
    for (const bad of ['42', 'vine', `${RECORDING}x`, RECORDING.replace(/-/g, ''), "1' or '1'='1"]) {
      expect(read(`q=vine&recording=${encodeURIComponent(bad)}`)).toMatchObject({
        ok: false,
        problem: 'The teaching to search in is not one a search knows.',
      });
    }
  });

  it('defaults to the kinds with a moment and every moment', () => {
    expect(RECORDING_SEARCH_KINDS).toEqual(['segment', 'chapter', 'note']);
    expect(accepted(`q=vine&recording=${RECORDING}`)).toEqual({
      ...defaultRecordingSearchRequest(RECORDING),
      query: 'vine',
    });
    expect(accepted(`q=vine&recording=${RECORDING}`)).toMatchObject({
      kinds: RECORDING_SEARCH_KINDS,
      perTeaching: null,
    });
    // An empty choice is the scoped default too, as it is the library's default outside.
    expect(accepted(`q=vine&kinds=&recording=${RECORDING}`).kinds).toEqual(RECORDING_SEARCH_KINDS);
  });

  it('still honours kinds that are named, every kind included', () => {
    expect(accepted(`q=vine&kinds=summary&recording=${RECORDING}`).kinds).toEqual(['summary']);
    expect(accepted(`q=vine&kinds=${SEARCHABLE_KINDS.join(',')}&recording=${RECORDING}`).kinds).toEqual(
      SEARCHABLE_KINDS,
    );
  });

  it('keeps every moment: a cap is refused, "all" is what it already does', () => {
    expect(read(`q=vine&per=1&recording=${RECORDING}`)).toMatchObject({
      ok: false,
      problem: 'A search inside one teaching keeps every moment.',
    });
    expect(read(`q=vine&per=3&recording=${RECORDING}`)).toMatchObject({ ok: false });
    expect(accepted(`q=vine&per=all&recording=${RECORDING}`).perTeaching).toBeNull();
  });

  it('writes the teaching into the address, so the cache key carries it, and round-trips', () => {
    const scoped = { ...defaultRecordingSearchRequest(RECORDING), query: 'vine' };
    expect(searchPath(scoped)).toBe(`/search?q=vine&recording=${RECORDING}`);
    expect(searchPath(scoped)).not.toBe(searchPath({ query: 'vine' }));
    expect(accepted(searchPath(scoped).slice('/search?'.length))).toEqual(scoped);

    const wider = { ...scoped, kinds: SEARCHABLE_KINDS, blend: 0 as const, offset: 10 };
    const address = searchPath(wider);
    expect(address).toBe(
      `/search?q=vine&kinds=${encodeURIComponent(SEARCHABLE_KINDS.join(','))}&mix=0&offset=10&recording=${RECORDING}`,
    );
    expect(accepted(address.slice('/search?'.length))).toEqual(wider);
  });
});

describe('how a match is explained', () => {
  it('buckets a meaning hit by its similarity at the two thresholds, inclusive at the top', () => {
    expect(meaningLabel(0.9)).toBe(MEANING_LABELS.strong);
    expect(meaningLabel(SIMILARITY_STRONG_MATCH)).toBe(MEANING_LABELS.strong);
    expect(meaningLabel(SIMILARITY_STRONG_MATCH - 0.001)).toBe(MEANING_LABELS.good);
    expect(meaningLabel(SIMILARITY_GOOD_MATCH)).toBe(MEANING_LABELS.good);
    expect(meaningLabel(SIMILARITY_GOOD_MATCH - 0.001)).toBe(MEANING_LABELS.related);
    expect(meaningLabel(0)).toBe(MEANING_LABELS.related);
    expect(SIMILARITY_STRONG_MATCH).toBe(0.55);
    expect(SIMILARITY_GOOD_MATCH).toBe(0.4);
  });

  it('splits a marked passage into runs, and reads an unpaired marker as text', () => {
    const marked = `Turn to ${SEARCH_MARK_START}Romans${SEARCH_MARK_END} ${SEARCH_MARK_START}8${SEARCH_MARK_END} today.`;
    expect(splitMarkedPassage(marked)).toEqual([
      { text: 'Turn to ', matched: false },
      { text: 'Romans', matched: true },
      { text: ' ', matched: false },
      { text: '8', matched: true },
      { text: ' today.', matched: false },
    ]);
    expect(splitMarkedPassage('nothing marked')).toEqual([{ text: 'nothing marked', matched: false }]);
    expect(splitMarkedPassage(`odd ${SEARCH_MARK_START}start`)).toEqual([
      { text: `odd ${SEARCH_MARK_START}start`, matched: false },
    ]);
    expect(splitMarkedPassage('')).toEqual([]);
  });
});
