import { afterAll, beforeAll, describe, expect, it, inject } from 'vitest';
import { sql } from 'drizzle-orm';
import {
  createDatabase,
  deleteMemberBlock,
  insertMemberBlock,
  insertNote,
  insertRecording,
  insertSeries,
  insertUser,
  listEmbeddingsForRecording,
  listSegments,
  listChapters,
  publishSummary,
  replaceChapters,
  replaceTranscript,
  runMigrations,
  searchEmbeddings,
  setRecordingPublication,
  setRecordingSeries,
  setSummaryPublication,
  upsertEmbeddings,
  withTransaction,
  type DatabaseHandle,
  type NewEmbedding,
  type SearchHitRow,
  type SearchQuery,
  type SegmentRow,
} from '@thp/db';
import { fakeVector } from '@thp/embed';
import {
  EMBEDDING_DIMENSIONS,
  RECORDING_SEARCH_KINDS,
  SEARCHABLE_KINDS,
  SEARCH_CANDIDATES_PER_ARM,
  SEARCH_MARK_END,
  SEARCH_MARK_START,
  buildPassageWindows,
  recordingMetadataText,
  type EmbeddingSourceKind,
  type PassageWindow,
} from '@thp/shared';
import { createThrowawayDatabase, type ThrowawayDatabase } from '../../../../tests/setup/throwaway-db';

/**
 * **The search query against a real database** ([3.10](docs/project/prd.md); project tdd 4.5).
 *
 * Rows are written the way the embed step writes them — one per **passage window** of the
 * transcript (`@thp/shared` `passages.ts`), per chapter, per note, for the published summary and
 * for the recording itself — with the fake embedder's vector for the text, and the query is driven
 * with vectors from the same fake, so "the query is the words of this passage" is a cosine
 * distance of zero and nothing else is near it. The fake is not semantic, and no test here
 * pretends it is: what is asserted is the *machinery* — that visibility holds inside the top-k,
 * that every filter narrows, that an exact citation is found by its words, that a row both arms
 * place outranks a row either places alone, and that a window is read back as a passage with the
 * lines either side of it.
 */

let target: ThrowawayDatabase;
let handle: DatabaseHandle;
let made = 0;

/** Every kind, balanced, every moment, the first twenty: what a test narrows from. */
const DEFAULTS: Omit<SearchQuery, 'readerId' | 'queryText' | 'queryVector'> = {
  kinds: SEARCHABLE_KINDS,
  blend: 0.5,
  perTeaching: null,
  perArm: SEARCH_CANDIDATES_PER_ARM,
  offset: 0,
  limit: 20,
};

/**
 * Forty seconds a line, unless a test says otherwise: two lines span more than the window's
 * minute, so every line is a window of its own and a test about one line is about one row. The
 * tests about windows proper write ten-second lines and get windows of several.
 */
const ONE_WINDOW_PER_LINE_MS = 40_000;

async function member(label: string): Promise<string> {
  made += 1;
  const row = await insertUser(
    { email: `${label}-${made}@example.test`, passwordHash: 'hash', displayName: label, role: 'member' },
    handle,
  );
  return row.id;
}

async function recording(title: string, recordedAt: string, published = true): Promise<string> {
  made += 1;
  const row = await insertRecording(
    { originalMediaKey: `originals/search-${made}.mp3`, title, recordedAt },
    handle,
  );
  if (published) await setRecordingPublication(row.id, new Date(), handle);
  return row.id;
}

function embeddingOf(
  sourceKind: EmbeddingSourceKind,
  sourceId: string,
  recordingId: string | null,
  text: string,
  extras: Partial<NewEmbedding> = {},
): NewEmbedding {
  return {
    sourceKind,
    sourceId,
    recordingId,
    ownerUserId: null,
    text,
    vector: fakeVector(text),
    model: 'fake-embed-1',
    ...extras,
  };
}

/** A window's row, as the embed step writes it: keyed on the seek point, carrying its extent. */
function windowRow(recordingId: string, window: PassageWindow): NewEmbedding {
  return embeddingOf('segment', window.sourceId, recordingId, window.text, {
    windowFirstSegmentId: window.firstSegmentId,
    windowLastSegmentId: window.lastSegmentId,
  });
}

/** A transcript of these lines, `lineMs` each, embedded per window as the step would embed it. */
async function transcriptOf(
  recordingId: string,
  lines: readonly string[],
  lineMs = ONE_WINDOW_PER_LINE_MS,
): Promise<SegmentRow[]> {
  const transcript = await replaceTranscript(
    {
      recordingId,
      language: 'en',
      confidence: 0.9,
      segments: lines.map((text, index) => ({
        startMs: index * lineMs,
        endMs: (index + 1) * lineMs,
        text,
      })),
    },
    handle,
  );
  const segments = await listSegments(transcript.id, handle);
  const windows = buildPassageWindows(segments);
  if (windows.length > 0) {
    await upsertEmbeddings(windows.map((window) => windowRow(recordingId, window)), handle);
  }
  return segments;
}

async function search(
  readerId: string,
  queryText: string,
  options: { readonly vector?: readonly number[] | null } & Partial<typeof DEFAULTS> = {},
): Promise<SearchHitRow[]> {
  const { vector, ...overrides } = options;
  return searchEmbeddings(
    {
      readerId,
      queryText,
      queryVector: vector === undefined ? fakeVector(queryText) : vector,
      ...DEFAULTS,
      ...overrides,
    },
    handle,
  );
}

beforeAll(async () => {
  target = await createThrowawayDatabase(inject('databaseUrl'), 'search');
  await runMigrations({ url: target.url });
  handle = createDatabase({ url: target.url, max: 4 });
}, 120_000);

afterAll(async () => {
  await handle?.close();
  await target?.drop();
}, 60_000);

describe('visibility holds inside the ranking (3.10.9)', () => {
  it('answers published rows and the reader’s own private notes, and never the rest', async () => {
    const reader = await member('reader');
    const other = await member('other');
    const shown = await recording('Visible teaching', '2026-01-10');
    const hidden = await recording('Hidden teaching', '2026-01-11', false);

    const line = 'The vine and the branches abide together.';
    await transcriptOf(shown, [line]);
    await transcriptOf(hidden, [line]);

    const mine = await insertNote(
      { recordingId: shown, authorId: reader, visibility: 'private', timestampMs: 0, text: `My private thought: ${line}` },
      handle,
    );
    const theirs = await insertNote(
      { recordingId: shown, authorId: other, visibility: 'private', timestampMs: 0, text: `Their private thought: ${line}` },
      handle,
    );
    const shared = await insertNote(
      { recordingId: shown, authorId: other, visibility: 'public', timestampMs: 0, text: `A shared thought: ${line}` },
      handle,
    );
    await upsertEmbeddings(
      [
        embeddingOf('note', mine.id, shown, mine.text ?? '', { ownerUserId: reader }),
        embeddingOf('note', theirs.id, shown, theirs.text ?? '', { ownerUserId: other }),
        embeddingOf('note', shared.id, shown, shared.text ?? ''),
      ],
      handle,
    );

    const hits = await search(reader, 'vine branches abide');
    const sources = hits.map((hit) => hit.sourceId);
    expect(hits.every((hit) => hit.recordingId === shown)).toBe(true);
    expect(sources).toContain(mine.id);
    expect(sources).toContain(shared.id);
    expect(sources).not.toContain(theirs.id);
    // The unpublished teaching's line says the same words and is not there.
    expect(hits.filter((hit) => hit.sourceKind === 'segment')).toHaveLength(1);
  });

  it('leaves out a public note whose author the reader has a block with, in both directions (finding 7)', async () => {
    // The notes list applies the block; search reads the same `note` row for the author, because a
    // public note's embedding carries none (docs/security-audit-2026-10-28.md, finding 7).
    const blocker = await member('blocker');
    const blocked = await member('blocked');
    const bystander = await member('bystander');
    const where = await recording('Blocked teaching', '2026-01-12');

    const line = 'The sower went out to sow the seed.';
    const blockersNote = await insertNote(
      { recordingId: where, authorId: blocker, visibility: 'public', timestampMs: 0, text: `Blocker says: ${line}` },
      handle,
    );
    const blockedsNote = await insertNote(
      { recordingId: where, authorId: blocked, visibility: 'public', timestampMs: 0, text: `Blocked says: ${line}` },
      handle,
    );
    const bystandersNote = await insertNote(
      { recordingId: where, authorId: bystander, visibility: 'public', timestampMs: 0, text: `Bystander says: ${line}` },
      handle,
    );
    await upsertEmbeddings(
      [
        embeddingOf('note', blockersNote.id, where, blockersNote.text ?? ''),
        embeddingOf('note', blockedsNote.id, where, blockedsNote.text ?? ''),
        embeddingOf('note', bystandersNote.id, where, bystandersNote.text ?? ''),
      ],
      handle,
    );
    await insertMemberBlock(blocker, blocked, handle);

    const words = 'sower sow seed';
    const forBlocked = (await search(blocked, words)).map((hit) => hit.sourceId);
    expect(forBlocked).toContain(blockedsNote.id);
    expect(forBlocked).toContain(bystandersNote.id);
    expect(forBlocked).not.toContain(blockersNote.id);

    const forBlocker = (await search(blocker, words)).map((hit) => hit.sourceId);
    expect(forBlocker).toContain(blockersNote.id);
    expect(forBlocker).toContain(bystandersNote.id);
    expect(forBlocker).not.toContain(blockedsNote.id);

    // Somebody with no block sees all three; and the block lifts cleanly.
    const forBystander = (await search(bystander, words)).map((hit) => hit.sourceId);
    expect(forBystander).toEqual(expect.arrayContaining([blockersNote.id, blockedsNote.id, bystandersNote.id]));
    await deleteMemberBlock(blocker, blocked, handle);
    expect((await search(blocked, words)).map((hit) => hit.sourceId)).toContain(blockersNote.id);
  });

  it('finds the published summary, and never a summary returned to draft', async () => {
    const reader = await member('reader');
    const id = await recording('Summarised teaching', '2026-02-01');
    const words = 'Grace upon grace, the summary says.';
    const summary = await publishSummary(id, words, handle);
    await setSummaryPublication(id, true, handle);
    await upsertEmbeddings([embeddingOf('summary', summary.id, id, words)], handle);

    const published = await search(reader, words);
    expect(published[0]).toMatchObject({
      sourceKind: 'summary',
      sourceId: summary.id,
      recordingId: id,
      text: words,
      // A summary is about the teaching as a whole: no moment to seek to, no lines around it.
      startMs: null,
      before: null,
      after: null,
    });

    // Returned to draft, the row is gated out of both arms before either ranks — the embed step
    // would also remove it, and this is the moment between the two.
    await setSummaryPublication(id, false, handle);
    const byMeaning = await search(reader, words);
    expect(byMeaning.map((hit) => hit.sourceId)).not.toContain(summary.id);
    const byWords = await search(reader, 'Grace upon grace', { vector: null });
    expect(byWords.map((hit) => hit.sourceId)).not.toContain(summary.id);
    expect([...byMeaning, ...byWords].some((hit) => hit.sourceKind === 'summary' && hit.recordingId === id)).toBe(false);
  });
});

describe('passage windows are the unit of a transcript hit (3.10.6)', () => {
  const reader = () => member('reader');

  /** Ten-second lines: a window holds up to six, steps after three, and an opening filler is kept in the text. */
  const LINES = [
    'We open where we left off last week in the gospel.',
    'Alright?',
    'The vine is Christ himself.',
    'The branches are those who abide in him.',
    'Apart from the vine a branch withers and dies.',
    'Abiding means remaining in his word daily.',
    'You see it?',
    'Next week we continue in chapter sixteen.',
  ] as const;

  it('finds a concept spread across four sentences as one window, seeking to content, with the lines either side', async () => {
    const me = await reader();
    const id = await recording('Windowed teaching', '2026-06-01');
    const segments = await transcriptOf(id, LINES, 10_000);
    const windows = buildPassageWindows(segments);

    // Two windows: the first six lines, and lines four to eight, which reach the end — one row
    // each, and no row for any sentence on its own.
    const rows = (await listEmbeddingsForRecording(id, handle)).filter((row) => row.sourceKind === 'segment');
    expect(windows.map((window) => window.segmentIds.length)).toEqual([6, 5]);
    expect(rows.map((row) => row.sourceId).sort()).toEqual(windows.map((window) => window.sourceId).sort());

    // The four sentences of the concept are one passage, and the hit is the window that holds
    // them — not any one of them.
    const concept = windows[0] as PassageWindow;
    const hits = await search(me, concept.text);
    const hit = hits.find((one) => one.recordingId === id);
    expect(hits.indexOf(hit as SearchHitRow)).toBe(0);
    expect(hit?.sourceKind).toBe('segment');
    expect(hit?.sourceId).toBe(concept.sourceId);
    expect(hit?.text).toBe(LINES.slice(0, 6).join(' '));
    for (const sentence of LINES.slice(2, 6)) expect(hit?.text).toContain(sentence);
    // The seek point is the window's first sentence, which is content; the context is the line
    // after the window's *last* sentence — never a line the passage already holds — and nothing
    // before a window that opens the transcript.
    expect(hit?.startMs).toBe(0);
    expect(hit?.before).toBeNull();
    expect(hit?.after).toBe(LINES[6]);
  });

  it('seeks past a filler at the window’s start, and reads the context around the whole window', async () => {
    const me = await reader();
    const id = await recording('Second-window teaching', '2026-06-02');
    const segments = await transcriptOf(id, LINES, 10_000);
    const windows = buildPassageWindows(segments);

    // The second window runs from "The branches" to the end; its context before is the sentence
    // before its first line, and there is nothing after it. The same lines were planted by the
    // test above, so the hit is picked out by recording — identical text is an identical vector.
    const second = windows[1] as PassageWindow;
    const middle = (await search(me, second.text)).find((hit) => hit.recordingId === id);
    expect(middle?.sourceId).toBe(segments[3]?.id);
    expect(middle?.startMs).toBe(30_000);
    expect(middle?.before).toBe(LINES[2]);
    expect(middle?.after).toBeNull();

    // A window that opens on a filler is keyed on, and seeks to, the sentence after it; the
    // filler stays in the passage.
    const fillerFirst = await recording('Filler-first teaching', '2026-06-03');
    const tailLines = ['You see it?', 'Next week we continue in chapter sixteen.', 'Bring your Bibles with you then.'];
    const tailSegments = await transcriptOf(fillerFirst, tailLines, 10_000);
    const [only] = buildPassageWindows(tailSegments);
    expect(only?.firstSegmentId).toBe(tailSegments[0]?.id);
    const tail = (await search(me, only?.text ?? '')).find((hit) => hit.recordingId === fillerFirst);
    expect(tail?.sourceId).toBe(tailSegments[1]?.id);
    expect(tail?.startMs).toBe(10_000);
    expect(tail?.text).toBe(tailLines.join(' '));
    expect(tail?.before).toBeNull();
    expect(tail?.after).toBeNull();
  });

  it('produces no row for a stretch of fillers only', async () => {
    const me = await reader();
    const id = await recording('Fillers teaching', '2026-06-03');
    await transcriptOf(id, ['Alright?', 'You see it?', 'Okay.', 'Amen.'], 10_000);
    expect((await listEmbeddingsForRecording(id, handle)).filter((row) => row.sourceKind === 'segment')).toEqual([]);
    const hits = await search(me, 'Alright? You see it?', { vector: null });
    expect(hits.filter((hit) => hit.recordingId === id)).toEqual([]);
  });
});

describe('the recording’s own row (3.10.4)', () => {
  it('finds a teaching by words that appear only in its title', async () => {
    const reader = await member('reader');
    const id = await recording('Epaphras of Colossae', '2026-07-01');
    await transcriptOf(id, ['A faithful minister is remembered by his prayers.']);
    const text = recordingMetadataText({
      title: 'Epaphras of Colossae',
      description: null,
      seriesTitle: null,
      summary: null,
    });
    await upsertEmbeddings([embeddingOf('recording', id, id, text)], handle);

    const hits = await search(reader, 'Epaphras Colossae', { vector: null });
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      sourceKind: 'recording',
      sourceId: id,
      recordingId: id,
      recordingTitle: 'Epaphras of Colossae',
      text: 'Epaphras of Colossae',
      startMs: null,
      before: null,
      after: null,
      textRank: 1,
      vectorRank: null,
    });
  });
});

describe('the controls', () => {
  let reader: string;
  let seriesId: string;
  let talkative: string;
  let quiet: string;
  const theme = 'Consider the lilies of the field, how they grow.';

  beforeAll(async () => {
    reader = await member('reader');
    seriesId = (await insertSeries({ title: 'Sermon on the Mount', description: null }, handle)).id;
    // A teaching that says the words in five passages, and one that says them once.
    talkative = await recording('Lilies, at length', '2026-03-05');
    quiet = await recording('Lilies, once', '2025-06-01');
    await setRecordingSeries(talkative, seriesId, handle);
    await transcriptOf(
      talkative,
      Array.from({ length: 5 }, (_unused, index) => `${theme} Part ${index + 1} of the lilies.`),
    );
    await transcriptOf(quiet, [theme]);
    const note = await insertNote(
      { recordingId: quiet, authorId: reader, visibility: 'public', timestampMs: 0, text: `A note on the lilies of the field.` },
      handle,
    );
    await upsertEmbeddings([embeddingOf('note', note.id, quiet, note.text ?? '')], handle);
  });

  it('narrows to the kinds asked for', async () => {
    const notes = await search(reader, 'lilies of the field', { kinds: ['note'] });
    expect(notes.length).toBeGreaterThan(0);
    expect(notes.every((hit) => hit.sourceKind === 'note')).toBe(true);
    const passages = await search(reader, 'lilies of the field', { kinds: ['segment'] });
    expect(passages.every((hit) => hit.sourceKind === 'segment')).toBe(true);
    expect(passages.some((hit) => hit.recordingId === quiet)).toBe(true);
  });

  it('at the words-only stop no row is placed by meaning; at meaning-only none by words', async () => {
    // The service passes no vector at 0; the query runs the word arm alone whatever the vector.
    const wordsOnly = await search(reader, 'lilies of the field', { blend: 0, vector: null });
    expect(wordsOnly.length).toBeGreaterThan(0);
    expect(wordsOnly.every((hit) => hit.vectorRank === null && hit.similarity === null)).toBe(true);
    expect(wordsOnly.every((hit) => hit.textRank !== null)).toBe(true);
    // Scores are the words arm's share alone: (1 - 0) / (60 + rank).
    expect(wordsOnly[0]?.score).toBeCloseTo(1 / 61, 6);

    const meaningOnly = await search(reader, theme, { blend: 1 });
    expect(meaningOnly.length).toBeGreaterThan(0);
    expect(meaningOnly.every((hit) => hit.textRank === null && hit.textMarked === hit.text)).toBe(true);
    expect(meaningOnly.every((hit) => hit.vectorRank !== null)).toBe(true);
    expect(meaningOnly[0]?.score).toBeCloseTo(1 / 61, 6);
  });

  it('weighs the arms by the blend', async () => {
    // A row only the words arm can place: the vector is unrelated. Its score is (1 - s) / (K + rank).
    const leanWords = await search(reader, 'lilies of the field', { blend: 0.25, vector: fakeVector('unrelated') });
    const wordsRow = leanWords.find((hit) => hit.recordingId === quiet && hit.sourceKind === 'segment');
    expect(wordsRow?.vectorRank === null || wordsRow?.textRank !== null).toBe(true);
    if (wordsRow !== undefined && wordsRow.vectorRank === null) {
      expect(wordsRow.score).toBeCloseTo(0.75 / (60 + (wordsRow.textRank ?? 0)), 6);
    }
  });

  it('keeps one moment per teaching, or three, or every one', async () => {
    const one = await search(reader, 'lilies of the field', { perTeaching: 1, vector: null });
    const ids = one.map((hit) => hit.recordingId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain(talkative);
    expect(ids).toContain(quiet);

    const three = await search(reader, 'lilies of the field', { perTeaching: 3, vector: null });
    expect(three.filter((hit) => hit.recordingId === talkative)).toHaveLength(3);

    const every = await search(reader, 'lilies of the field', { perTeaching: null, vector: null });
    expect(every.filter((hit) => hit.recordingId === talkative)).toHaveLength(5);
    // The strongest of a teaching is the one kept: the cap takes the top of the same order.
    expect(one.find((hit) => hit.recordingId === talkative)?.embeddingId).toBe(
      every.find((hit) => hit.recordingId === talkative)?.embeddingId,
    );
  });

  it('pages by offset in a stable order, with disjoint pages', async () => {
    const all = await search(reader, 'lilies', { vector: null, limit: 20 });
    expect(all.length).toBeGreaterThanOrEqual(6);
    const first = await search(reader, 'lilies', { vector: null, limit: 3, offset: 0 });
    const second = await search(reader, 'lilies', { vector: null, limit: 3, offset: 3 });
    expect(first.map((hit) => hit.embeddingId)).toEqual(all.slice(0, 3).map((hit) => hit.embeddingId));
    expect(second.map((hit) => hit.embeddingId)).toEqual(all.slice(3, 6).map((hit) => hit.embeddingId));
    const firstIds = new Set(first.map((hit) => hit.embeddingId));
    expect(second.some((hit) => firstIds.has(hit.embeddingId))).toBe(false);
  });

  it('marks the matched terms in a words hit’s passage, and nowhere else', async () => {
    const [hit] = await search(reader, 'lilies field', { kinds: ['segment'], vector: null, perTeaching: 1 });
    expect(hit?.textMarked).toContain(`${SEARCH_MARK_START}lilies${SEARCH_MARK_END}`);
    expect(hit?.textMarked).toContain(`${SEARCH_MARK_START}field${SEARCH_MARK_END}`);
    expect(hit?.text).not.toContain(SEARCH_MARK_START);
    expect(hit?.before ?? '').not.toContain(SEARCH_MARK_START);
    expect(hit?.after ?? '').not.toContain(SEARCH_MARK_START);
    // Stripped of its markers the marked passage is the passage.
    expect(hit?.textMarked.replaceAll(SEARCH_MARK_START, '').replaceAll(SEARCH_MARK_END, '')).toBe(hit?.text);
  });
});

describe('an exact citation is found by its words (3.10.5)', () => {
  it('matches the passage that says it, with its neighbours for context, and no passage that does not', async () => {
    const reader = await member('reader');
    const id = await recording('Romans teaching', '2026-04-01');
    const segments = await transcriptOf(id, [
      'Let us open our Bibles.',
      'Turn with me to Romans 8:28 this morning.',
      'All things work together for good.',
    ]);

    // A vector from unrelated words, so only the word arm can place the line — and it is still
    // first, because the vector arm's nearest rows are all one-arm rows too and it has two ranks.
    const hits = await search(reader, 'Romans 8:28', { vector: fakeVector('something else entirely') });
    expect(hits[0]?.sourceId).toBe(segments[1]?.id);
    const cited = hits[0];
    expect(cited?.textRank).toBe(1);
    expect(cited?.startMs).toBe(ONE_WINDOW_PER_LINE_MS);
    expect(cited?.before).toBe('Let us open our Bibles.');
    expect(cited?.after).toBe('All things work together for good.');
    // On words alone, the lines around it are not matches at all.
    const wordsOnly = await search(reader, 'Romans 8:28', { vector: null });
    expect(wordsOnly.map((hit) => hit.sourceId)).toEqual([segments[1]?.id]);
  });

  it('runs on words alone when there is no vector, which is the degraded search', async () => {
    const reader = await member('reader');
    const id = await recording('Words-only teaching', '2026-04-02');
    const [segment] = await transcriptOf(id, ['Blessed are the peacemakers.']);
    const hits = await search(reader, 'peacemakers', { vector: null });
    expect(hits.map((hit) => hit.sourceId)).toEqual([segment?.id]);
    expect(hits[0]?.vectorRank).toBeNull();
    expect(hits[0]?.textRank).toBe(1);
  });
});

describe('similarity rides on every vector hit', () => {
  it('is the cosine similarity for a row the vector arm placed, and null for a words-only hit', async () => {
    const reader = await member('reader');
    const id = await recording('Similarity teaching', '2026-08-01');
    const line = 'Blessed are the merciful, for they shall obtain mercy.';
    const [segment] = await transcriptOf(id, [line]);

    // The query is the passage's own words: the fake answers the same unit vector, so the
    // similarity is one, to floating-point.
    const exact = (await search(reader, line)).find((hit) => hit.sourceId === segment?.id);
    expect(exact?.vectorRank).toBe(1);
    expect(exact?.similarity).toBeCloseTo(1, 4);

    // A vector part-way towards the passage: the similarity is what was blended in, and every row
    // the arm placed carries one in range.
    const leaning = (await search(reader, line, { vector: blend(fakeVector(line), fakeVector('far away'), 0.8) })).find(
      (hit) => hit.sourceId === segment?.id,
    );
    expect(leaning?.similarity).toBeGreaterThan(0.7);
    expect(leaning?.similarity).toBeLessThan(1);
    for (const hit of await search(reader, line)) {
      if (hit.vectorRank === null) continue;
      expect(hit.similarity).toBeGreaterThanOrEqual(-1);
      expect(hit.similarity).toBeLessThanOrEqual(1);
    }

    // No vector, no similarity: the word arm alone placed the row.
    const wordsOnly = await search(reader, 'merciful mercy', { vector: null });
    expect(wordsOnly.map((hit) => hit.sourceId)).toEqual([segment?.id]);
    expect(wordsOnly[0]?.similarity).toBeNull();
    expect(wordsOnly[0]?.vectorRank).toBeNull();
  });
});

describe('the fusion order (project tdd 4.5)', () => {
  it('ranks a row both arms place above a row either places alone', async () => {
    const reader = await member('reader');
    const id = await recording('Fusion teaching', '2026-05-01');
    const query = 'the shepherd leaves the ninety-nine';
    const chapters = await replaceChapters(
      id,
      [
        { startMs: 0, title: 'Both arms', summary: query },
        { startMs: 10_000, title: 'Meaning only', summary: 'Nothing in common with the words.' },
        { startMs: 20_000, title: 'Words only', summary: `A long chapter in which the shepherd leaves the ninety-nine and many other things besides.` },
        { startMs: 30_000, title: 'Neither', summary: 'Unrelated entirely.' },
      ],
      { model: 'fake' },
      handle,
    );
    const [both, meaning, words, neither] = await listChapters(id, handle);

    // The meaning-only row's vector leans towards the query without being it, so it is the vector
    // arm's second nearest and nothing the word arm can see.
    const near = blend(fakeVector(`Both arms\n\n${query}`), fakeVector('far away'), 0.9);
    await upsertEmbeddings(
      [
        embeddingOf('chapter', both?.id ?? '', id, `Both arms\n\n${query}`),
        embeddingOf('chapter', meaning?.id ?? '', id, 'Meaning only\n\nNothing in common with the words.', { vector: near }),
        embeddingOf('chapter', words?.id ?? '', id, `Words only\n\n${words?.summary ?? ''}`),
        embeddingOf('chapter', neither?.id ?? '', id, 'Neither\n\nUnrelated entirely.'),
      ],
      handle,
    );
    expect(chapters).toHaveLength(4);

    const hits = await search(reader, query, { vector: fakeVector(`Both arms\n\n${query}`) });
    expect(hits[0]?.sourceId).toBe(both?.id);
    expect(hits[0]?.vectorRank).toBe(1);
    expect(hits[0]?.textRank).toBe(1);
    // Behind it, in some order, the two single-arm rows: second nearest by meaning, second by words.
    // The vector arm answers its nearest rows whatever their distance, so the fourth chapter and
    // other suites' lines trail in after those two, each with a single, worse rank.
    expect(hits.slice(1, 3).map((hit) => hit.sourceId).sort()).toEqual([meaning?.id, words?.id].sort());
    const fourth = hits.findIndex((hit) => hit.sourceId === neither?.id);
    expect(fourth === -1 || fourth >= 3).toBe(true);
    // Every row's score is the sum of its reciprocal ranks, so the first is strictly ahead.
    expect(hits[0]?.score ?? 0).toBeGreaterThan(hits[1]?.score ?? 0);
    expect(hits[0]?.sourceKind).toBe('chapter');
    expect(hits[0]?.startMs).toBe(0);
  });
});

/** A unit vector between two others — close to the first, and not equal to it. */
function blend(a: readonly number[], b: readonly number[], weight: number): number[] {
  const raw = Array.from({ length: EMBEDDING_DIMENSIONS }, (_unused, index) =>
    weight * (a[index] ?? 0) + (1 - weight) * (b[index] ?? 0),
  );
  const norm = Math.sqrt(raw.reduce((sum, value) => sum + value * value, 0));
  return raw.map((value) => value / norm);
}

describe('inside one teaching (3.10.12)', () => {
  /** A unit vector: the direction of `base`, nudged towards `noise` by `weight`. */
  function nudged(base: readonly number[], noise: readonly number[], weight: number): number[] {
    const raw = base.map((value, index) => value + weight * (noise[index] ?? 0));
    const norm = Math.sqrt(raw.reduce((sum, value) => sum + value * value, 0));
    return raw.map((value) => value / norm);
  }

  function cosine(a: readonly number[], b: readonly number[]): number {
    return a.reduce((sum, value, index) => sum + value * (b[index] ?? 0), 0);
  }

  it('answers only that teaching’s rows, from both arms, every moment of it', async () => {
    const reader = await member('scoped-reader');
    const here = await recording('Scoped teaching', '2026-02-01');
    const elsewhere = await recording('Another teaching', '2026-02-02');
    const lines = [
      'The mustard seed is the smallest of all seeds.',
      'Yet the mustard seed grows into the largest of plants.',
      'Birds rest in the branches of the mustard tree.',
    ];
    await transcriptOf(here, lines);
    await transcriptOf(elsewhere, lines);

    const words = 'mustard seed';
    const library = await search(reader, words, { perTeaching: 1 });
    expect(library.map((hit) => hit.recordingId)).toEqual(expect.arrayContaining([here, elsewhere]));

    const scoped = await search(reader, words, { recordingId: here, perTeaching: null, kinds: RECORDING_SEARCH_KINDS });
    expect(scoped.length).toBeGreaterThan(0);
    expect(scoped.every((hit) => hit.recordingId === here)).toBe(true);
    // Every one of its three lines, not one per teaching: the scoped search keeps every moment.
    expect(scoped.filter((hit) => hit.sourceKind === 'segment')).toHaveLength(3);
    // Both arms ran, and both kept to the teaching.
    expect(scoped.some((hit) => hit.textRank !== null)).toBe(true);
    expect(scoped.some((hit) => hit.vectorRank !== null)).toBe(true);
    expect(scoped.every((hit) => hit.startMs !== null)).toBe(true);
  });

  it('answers nothing to a reader who cannot see the teaching, and keeps another member’s private note out', async () => {
    const reader = await member('scoped-outsider');
    const other = await member('scoped-other');
    const draft = await recording('Scoped draft', '2026-02-03', false);
    const shown = await recording('Scoped shown', '2026-02-04');
    const line = 'The lamp is set on a stand to give light to the house.';
    await transcriptOf(draft, [line]);
    const theirs = await insertNote(
      { recordingId: shown, authorId: other, visibility: 'private', timestampMs: 0, text: `Private: ${line}` },
      handle,
    );
    await upsertEmbeddings([embeddingOf('note', theirs.id, shown, theirs.text ?? '', { ownerUserId: other })], handle);

    expect(await search(reader, 'lamp stand light', { recordingId: draft })).toEqual([]);
    expect(await search(reader, 'lamp stand light', { recordingId: shown })).toEqual([]);
    // The owner still finds their own note there: the scope narrows, it does not decide visibility.
    const owners = await search(other, 'lamp stand light', { recordingId: shown });
    expect(owners.map((hit) => hit.sourceId)).toEqual([theirs.id]);
  });

  it('ranks the teaching’s rows exactly when the library’s nearest rows are all elsewhere', async () => {
    // The shape that defeats an HNSW scan with a filter: many teachings whose rows sit right next to
    // the query, and the one searched whose rows are all further away. The index hands back its
    // `ef_search` nearest candidates before the filter, every one of them from somewhere else.
    const reader = await member('exact-reader');
    const query = fakeVector('exact ranking anchor');
    const decoys = 30;
    for (let index = 0; index < decoys; index += 1) {
      const decoy = await recording(`Decoy teaching ${index}`, '2026-03-01');
      await upsertEmbeddings(
        [0, 1, 2].map((line) =>
          embeddingOf('chapter', crypto.randomUUID(), decoy, `Decoy chapter ${index}.${line}`, {
            vector: nudged(query, fakeVector(`decoy ${index}.${line}`), 0.3),
          }),
        ),
        handle,
      );
    }
    const here = await recording('The teaching searched', '2026-03-02');
    const segments = await transcriptOf(
      here,
      Array.from({ length: 12 }, (_, index) => `Line ${index} of the teaching searched.`),
    );
    const own = await listEmbeddingsForRecording(here, handle);
    expect(own).toHaveLength(segments.length);
    // Distances computed here from the vectors the rows carry: the order the arm must answer.
    const expected = [...own]
      .map((row) => ({ id: row.id, similarity: cosine(query, fakeVector(row.text)) }))
      .sort((a, b) => b.similarity - a.similarity);

    /**
     * Run `work` with the HNSW index as the planner's only index on the table, then roll back.
     *
     * Every other index is dropped inside the transaction — DDL is transactional, so the rollback
     * puts them back — because with the `recording_id` btree, or the `(source_kind, source_id)`
     * one the kinds filter can use, a small table is cheaper to read through them and sort, and the
     * test would never meet the index it is about. A library of thousands of
     * teachings is where the planner weighs the other way; this is that, on demand. Sequential
     * scans are priced out, the candidate list is pgvector's default, and iterative widening is off.
     */
    class RolledBack<T> {
      constructor(readonly value: T) {}
    }
    const indexOnly = async <T>(work: (tx: Parameters<Parameters<typeof withTransaction>[0]>[0]) => Promise<T>) => {
      try {
        await withTransaction(async (tx) => {
          // Constraints first (their indexes go with them), then every other index but the HNSW.
          const constraints = (await tx.execute(sql`
            select conname from pg_constraint
            where conrelid = 'embedding'::regclass and contype in ('p', 'u')`)) as unknown as { conname: string }[];
          for (const { conname } of constraints) {
            await tx.execute(sql.raw(`alter table embedding drop constraint "${conname}" cascade`));
          }
          const indexes = (await tx.execute(sql`
            select indexname from pg_indexes
            where tablename = 'embedding' and indexname <> 'embedding_vector_hnsw_idx'`)) as unknown as {
            indexname: string;
          }[];
          for (const { indexname } of indexes) {
            await tx.execute(sql.raw(`drop index "${indexname}"`));
          }
          await tx.execute(sql`set local enable_seqscan = off`);
          await tx.execute(sql`set local hnsw.ef_search = 40`);
          await tx.execute(sql`set local hnsw.iterative_scan = off`);
          throw new RolledBack(await work(tx));
        }, handle);
      } catch (caught) {
        if (caught instanceof RolledBack) return caught.value as T;
        throw caught;
      }
      throw new Error('unreachable: the transaction always rolls back');
    };

    // The control: the unscoped arm's own shape, filtered to the teaching, under the same settings.
    // It loses rows — which is what makes the assertion below about the scoped query mean something.
    const naive = await indexOnly(async (tx) =>
      tx.execute(sql`
        select id from embedding
        where recording_id = ${here}
        order by embedding <=> ${`[${query.join(',')}]`}::vector
        limit 100`),
    );
    expect((naive as unknown as unknown[]).length).toBeLessThan(own.length);
    // And the rollback put the indexes back.
    const indexes = await handle.db.execute(
      sql`select 1 from pg_indexes where indexname = 'embedding_recording_idx'`,
    );
    expect((indexes as unknown as unknown[]).length).toBe(1);

    const hits = await indexOnly((tx) =>
      searchEmbeddings(
        {
          ...DEFAULTS,
          readerId: reader,
          queryText: 'exact ranking anchor',
          queryVector: query,
          blend: 1,
          perTeaching: null,
          recordingId: here,
          limit: 50,
        },
        tx,
      ),
    );
    expect(hits.map((hit) => hit.embeddingId)).toEqual(expected.map((row) => row.id));
    expect(hits.map((hit) => hit.vectorRank)).toEqual(expected.map((_, index) => index + 1));
    for (const [index, hit] of hits.entries()) {
      expect(hit.similarity).toBeCloseTo(expected[index]?.similarity ?? Number.NaN, 5);
    }
  });
});
