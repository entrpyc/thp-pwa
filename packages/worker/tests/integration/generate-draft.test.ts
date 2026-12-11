import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';
import postgres from 'postgres';
import {
  createDatabase,
  enqueueJob,
  findRecordingById,
  findSummaryByRecording,
  insertRecording,
  insertUser,
  listPendingReviews,
  replaceChapters,
  replaceTranscript,
  runMigrations,
  type DatabaseHandle,
  type JobRow,
} from '@thp/db';
import type { BibleSource } from '@thp/bible';
import {
  REVIEW_KINDS,
  ROLE,
  type ReviewKind,
  type ReviewProvenance,
} from '@thp/shared';
import { DOMAIN_EVENT_MESSAGE } from '@thp/shared/observability/events';
import { setLogSink, type LogLine } from '@thp/shared/observability/logger';
import { GenerationError, fakeGenerator, type Generator } from '../../src/generate';
import { createHandlers } from '../../src/handlers';
import { runJob } from '../../src/run-job';
import { createThrowawayDatabase, type ThrowawayDatabase } from '../../../../tests/setup/throwaway-db';

/**
 * The `generate_draft` handler, against a real database.
 *
 * **The provider is the only thing faked**, and it is faked by configuration rather than by a mock:
 * a `Generator` is handed in exactly as the loop is handed a handler registry. Everything else is
 * real, because everything else is what the criteria are about — two rows that genuinely survive
 * being written twice, a provenance that genuinely reads back, and a failure that genuinely leaves
 * the ledger saying why.
 *
 * The property this suite exists for above all others is the last one: **nothing it writes is
 * member-visible.** A generation that quietly created a summary or filled in the description would
 * be the review gate not existing.
 */

const databaseUrl = inject('databaseUrl');

const DRAFT = {
  summary: 'The teaching stays with the second chapter of the letter throughout.',
  description: 'A close reading of the second chapter.',
  // The book comes as words, because that is what a model has. Each entry points at the line that
  // cites it and copies the words that do. One out-of-canon proposal, one repeat, and one real
  // passage the transcript never mentions, so a run's ordinary answer exercises the dropping, the
  // collapsing, and the check that the speaker actually cited it.
  citations: [
    { book: 'Romans', chapter: 8, verseStart: 1, verseEnd: 4, anchorMs: 8000, evidence: 'Romans chapter eight, verses one to four' },
    { book: 'John', chapter: 3, verseStart: 16, verseEnd: 16, anchorMs: 12_000, evidence: 'John three sixteen' },
    { book: 'Romans', chapter: 8, verseStart: 1, verseEnd: 4, anchorMs: 8000, evidence: 'Romans chapter eight' },
    { book: 'Hezekiah', chapter: 2, verseStart: 1, verseEnd: 1, anchorMs: 0, evidence: 'Good morning' },
    { book: 'Psalm', chapter: 23, anchorMs: 4000, evidence: 'the Lord is my shepherd' },
  ],
  // The tree as a model proposes it: themes with points, offsets copied from the lines. One blank
  // point and one point nested under a point, so a run's ordinary answer exercises the dropping.
  mindMap: {
    themes: [
      {
        label: 'Picking up the second chapter',
        anchorMs: 4000,
        points: [
          { label: 'Where the letter left off', anchorMs: 0 },
          { label: '   ' },
          { label: 'Slowed down phrase by phrase', points: [{ label: 'too deep' }] },
        ],
      },
      { label: 'A closing charge', points: [] },
    ],
  },
};

/**
 * What a hand-built `Generator` in this file says about chapters.
 *
 * This suite drives `generate_draft` and nothing else, so a segmentation reaching one of these stubs
 * would mean the wrong handler ran — worth failing loudly rather than answering with an empty list,
 * which would look exactly like a teaching too short to divide ([3.22.4](docs/project/prd.md)).
 */
const neverSegments = {
  segmentChapters: () =>
    Promise.reject(new Error('this suite is about generate_draft; nothing here segments chapters')),
  writeReflections: () =>
    Promise.reject(new Error('this suite is about generate_draft; nothing here writes questions')),
} satisfies Pick<Generator, 'segmentChapters' | 'writeReflections'>;

let target: ThrowawayDatabase;
let sql: postgres.Sql;
let handle: DatabaseHandle;
let recordings = 0;
let captured: LogLine[] = [];
let restoreSink: () => void;

/** A recording with a transcript behind it, and a claimed `generate_draft` job against it. */
async function claimedJob(
  options: { transcript?: boolean; payload?: unknown; segments?: string[] } = {},
): Promise<JobRow> {
  recordings += 1;
  const recording = await insertRecording(
    {
      originalMediaKey: `originals/generate-${recordings}-${Date.now().toString(36)}.mp3`,
      title: `Teaching ${recordings}`,
      recordedAt: '2026-08-16',
    },
    handle,
  );

  if (options.transcript !== false) {
    const texts = options.segments ?? [
      'Good morning, and welcome to this teaching.',
      'We are picking up in the second chapter.',
      'Turn with me to Romans chapter eight, verses one to four.',
      'Jesus said it plainly in John three sixteen.',
    ];
    await replaceTranscript(
      {
        recordingId: recording.id,
        language: 'en',
        confidence: 0.94,
        segments: texts.map((text, index) => ({
          startMs: index * 4000,
          endMs: (index + 1) * 4000,
          text,
        })),
      },
      handle,
    );
  }

  const job = await enqueueJob(
    {
      recordingId: recording.id,
      step: 'generate_draft',
      correlationId: `generate-${recordings}-correlation`,
      ...(options.payload === undefined ? {} : { payload: options.payload }),
    },
    handle,
  );
  await sql`update job set status = 'running', started_at = now() where id = ${job.id}`;
  return { ...job, status: 'running', startedAt: new Date() };
}

/** Every review item for a recording, in the order they were written. */
async function items(recordingId: string): Promise<
  { id: string; kind: ReviewKind; status: string; fields: unknown; provenance: unknown }[]
> {
  return (await sql`
    select id, kind::text as kind, status::text as status, fields, provenance
    from review_item where recording_id = ${recordingId} order by created_at, kind
  `) as unknown as {
    id: string;
    kind: ReviewKind;
    status: string;
    fields: unknown;
    provenance: unknown;
  }[];
}

/**
 * A verse source that answers every citation and says which call it was.
 *
 * Handed in exactly as the generator is, so this suite reaches no Bible API either — and built
 * fresh per run, so "how many calls did this job make" is a question about one job.
 */
function countingBibleSource(): BibleSource {
  let calls = 0;
  return {
    name: 'counting',
    async readPassage(citation) {
      calls += 1;
      const verses = [];
      for (let number = citation.verseStart; number <= citation.verseEnd; number += 1) {
        verses.push({ number, text: `Verse ${number} as the source has it.` });
      }
      return { verses, requestId: `call-${calls}` };
    },
  };
}

function run(
  job: JobRow,
  generator: Generator = fakeGenerator(DRAFT),
  bibleSource: BibleSource = countingBibleSource(),
): Promise<JobRow> {
  return runJob(job, createHandlers({ generator, bibleSource, executor: handle }), {
    executor: handle,
  });
}

beforeAll(async () => {
  target = await createThrowawayDatabase(databaseUrl, 'generate_draft');
  await runMigrations({ url: target.url });
  sql = postgres(target.url, { max: 4, onnotice: () => {} });
  handle = createDatabase({ url: target.url, max: 6 });
}, 180_000);

afterAll(async () => {
  await handle?.close();
  await sql?.end({ timeout: 5 });
  await target?.drop();
}, 60_000);

beforeEach(() => {
  captured = [];
  restoreSink = setLogSink((line) => captured.push(line));
  return () => restoreSink();
});

describe('the mind map draft ([3.8.1](docs/project/prd.md))', () => {
  it('writes a tree-shaped draft: the title as root, themes under it, points under them', async () => {
    const job = await claimedJob();

    const row = await run(job);
    expect(row.status).toBe('succeeded');

    const item = (await items(job.recordingId)).find((one) => one.kind === 'mind_map');
    expect(item?.status).toBe('draft');
    const tree = (item?.fields as { mindMap: { label: string; anchorMs: number | null; children: { label: string; anchorMs: number | null; children: { label: string; anchorMs: number | null; children: unknown[] }[] }[] } }).mindMap;
    expect(tree.label).toBe(`Teaching ${recordings}`);
    expect(tree.anchorMs).toBeNull();
    expect(tree.children.map((one) => [one.label, one.anchorMs])).toEqual([
      ['Picking up the second chapter', 4000],
      ['A closing charge', null],
    ]);
    // The blank point is gone; the nested point is kept as a leaf, its own child dropped.
    expect(tree.children[0]?.children.map((one) => [one.label, one.anchorMs])).toEqual([
      ['Where the letter left off', 0],
      ['Slowed down phrase by phrase', null],
    ]);
    expect(tree.children[0]?.children.every((one) => one.children.length === 0)).toBe(true);

    // What did not fit is a number on the run, beside the citations' numbers.
    expect(row.providerMeta).toMatchObject({ mindMapNodesDropped: 2 });
    expect(captured.filter((line) => line.message === 'generate_draft.mind_map_nodes_discarded')).toEqual(
      [expect.objectContaining({ dropped: 2 })],
    );
  });

  it('maps a teaching with chapters chapter by chapter: one call per chapter over its own lines, the chapters as the first level', async () => {
    const job = await claimedJob({
      segments: ['Opening words.', 'More opening.', 'The turn.', 'Closing words.'],
    });
    await replaceChapters(
      job.recordingId,
      [
        { startMs: 0, title: 'The opening', summary: 'How it starts.', editedByAdmin: false },
        { startMs: 8000, title: 'The turn', summary: 'Where it goes.', editedByAdmin: false },
      ],
      { model: 'test', modelVersion: '1', promptVersion: 'test' },
      handle,
    );
    const model = fakeGenerator(DRAFT);

    const row = await run(job, model);
    expect(row.status).toBe('succeeded');

    // One call for the two whole-teaching kinds, then one per chapter for the map and the
    // scripture together, each handed only that chapter's lines and told which chapter it is.
    expect(model.requests.map((one) => [one.kinds, one.lines.map((line) => line.startMs), one.chapter])).toEqual([
      [['summary', 'recording_metadata'], [0, 4000, 8000, 12000], undefined],
      [['scripture', 'mind_map'], [0, 4000], { title: 'The opening', summary: 'How it starts.' }],
      [['scripture', 'mind_map'], [8000, 12000], { title: 'The turn', summary: 'Where it goes.' }],
    ]);
    expect(row.providerMeta).toMatchObject({ generationCalls: 3 });

    const item = (await items(job.recordingId)).find((one) => one.kind === 'mind_map');
    const tree = (item?.fields as { mindMap: { label: string; children: { label: string; anchorMs: number | null; children: { label: string; children: { label: string; children: unknown[] }[] }[] }[] } }).mindMap;
    expect(tree.label).toBe(`Teaching ${recordings}`);
    // The chapters, anchored at their starts; the script's themes under each; its points under those.
    expect(tree.children.map((one) => [one.label, one.anchorMs])).toEqual([
      ['The opening', 0],
      ['The turn', 8000],
    ]);
    for (const chapter of tree.children) {
      expect(chapter.children.map((one) => one.label)).toEqual([
        'Picking up the second chapter',
        'A closing charge',
      ]);
      expect(chapter.children[0]?.children.map((one) => one.label)).toEqual([
        'Where the letter left off',
        'Slowed down phrase by phrase',
      ]);
      expect(chapter.children[0]?.children.every((one) => one.children.length === 0)).toBe(true);
    }
    // What did not fit, counted across both chapters' answers.
    expect(row.providerMeta).toMatchObject({ mindMapNodesDropped: 4 });

    // The other kinds are untouched by the split: one row each, as before.
    expect((await items(job.recordingId)).map((one) => one.kind).sort()).toEqual([...REVIEW_KINDS].sort());
  });

  it('still writes a map for a script that says nothing about one, read off the transcript', async () => {
    const { mindMap: _omitted, ...withoutMap } = DRAFT;
    const job = await claimedJob({ segments: ['One.', 'Two.', 'Three.'] });

    await run(job, fakeGenerator(withoutMap));

    const item = (await items(job.recordingId)).find((one) => one.kind === 'mind_map');
    const tree = (item?.fields as { mindMap: { children: { anchorMs: number | null }[] } }).mindMap;
    expect(tree.children.length).toBeGreaterThan(0);
    expect(tree.children[0]?.anchorMs).toBe(0);
  });

  it('fails the job and writes nothing when the tree comes back as prose', async () => {
    const job = await claimedJob();
    const prose: Generator = {
      ...neverSegments,
      name: 'prose',
      generate: async () => ({
        drafts: {
          summary: DRAFT.summary,
          recording_metadata: DRAFT.description,
          scripture: [],
          mind_map: 'Grace, then law, then hope.',
        },
        promptVersion: 'draft-2',
        spend: {
          model: 'prose',
          modelVersion: 'prose-1',
          inputTokens: 0,
          outputTokens: 0,
          costUsd: 0,
          requestId: 'prose-2',
        },
      }),
    };

    const row = await run(job, prose);

    expect(row.status).toBe('failed');
    expect(row.error).toContain('tree of themes');
    expect(await items(job.recordingId)).toHaveLength(0);
  });
});

/**
 * **Scripture is asked about chapter by chapter** ([3.7.11](docs/project/prd.md)).
 *
 * A model reading one chapter is asked what that chapter cites, and its answer is checked against
 * that chapter's lines. The teaching's draft is every chapter's answer in playback order — so a
 * passage the speaker returns to is in it once for each chapter that cites it.
 */
describe('scripture on a teaching with chapters ([3.7.11](docs/project/prd.md))', () => {
  /** Two chapters over the four default lines: the first two, then the two that cite scripture. */
  async function chaptered(options: Parameters<typeof claimedJob>[0] = {}): Promise<JobRow> {
    const job = await claimedJob(options);
    await replaceChapters(
      job.recordingId,
      [
        { startMs: 0, title: 'The opening', summary: 'How it starts.', editedByAdmin: false },
        { startMs: 8000, title: 'The turn', summary: 'Where it goes.', editedByAdmin: false },
      ],
      { model: 'test', modelVersion: '1', promptVersion: 'test' },
      handle,
    );
    return job;
  }

  /** A generator that bills every call the same, and can be made to refuse the nth. */
  function billing(inner: Generator, refuseCall: number | null = null): Generator {
    let calls = 0;
    return {
      ...inner,
      name: 'billing',
      async generate(request) {
        calls += 1;
        if (calls === refuseCall) throw new GenerationError('the provider answered 529 overloaded');
        const result = await inner.generate(request);
        return {
          ...result,
          spend: { ...result.spend, inputTokens: 1000, outputTokens: 100, costUsd: 0.01, requestId: `call-${calls}` },
        };
      },
    };
  }

  it('asks each chapter for its own passages and writes them in the order they are cited', async () => {
    const job = await chaptered();
    const model = fakeGenerator(DRAFT);

    const row = await run(job, model);
    expect(row.status).toBe('succeeded');

    // The whole transcript is read once, for the summary and the description; scripture is not in
    // that call at all.
    expect(model.requests.map((one) => [one.kinds, one.lines.map((line) => line.startMs)])).toEqual([
      [['summary', 'recording_metadata'], [0, 4000, 8000, 12_000]],
      [['scripture', 'mind_map'], [0, 4000]],
      [['scripture', 'mind_map'], [8000, 12_000]],
    ]);

    const scripture = (await items(job.recordingId)).find((one) => one.kind === 'scripture');
    expect(scripture?.status).toBe('draft');
    // Playback order (3.7.12): Romans is cited at 00:08 and John at 00:12, whatever the canon says.
    expect(scripture?.fields).toEqual({
      citations: [
        { book: 'romans', chapter: 8, verseStart: 1, verseEnd: 4, anchorMs: 8000 },
        { book: 'john', chapter: 3, verseStart: 16, verseEnd: 16, anchorMs: 12_000 },
      ],
    });
    // What was not usable is counted across every chapter's answer, as one run: the book outside
    // the canon and the unsupported psalm in the first chapter, the repeat in the second.
    expect(row.providerMeta).toMatchObject({
      generationCalls: 3,
      citationsDropped: 1,
      citationsUnsupported: 1,
      citationsDuplicated: 1,
    });
  });

  it('keeps a passage cited in two chapters in both, each with its own anchor', async () => {
    const job = await chaptered({
      segments: [
        'Turn with me to Romans chapter eight, verse one.',
        'There is therefore now no condemnation.',
        'Remember where we began, in Romans chapter eight, verse one.',
        'And hear John three sixteen beside it.',
      ],
    });
    const romans = { book: 'Romans', chapter: 8, verseStart: 1, verseEnd: 1, evidence: 'Romans chapter eight, verse one' };

    const row = await run(
      job,
      fakeGenerator({
        ...DRAFT,
        citations: [
          { ...romans, anchorMs: 0 },
          { ...romans, anchorMs: 8000 },
          { book: 'John', chapter: 3, verseStart: 16, verseEnd: 16, anchorMs: 12_000, evidence: 'John three sixteen' },
        ],
      }),
    );

    expect(row.status).toBe('succeeded');
    const scripture = (await items(job.recordingId)).find((one) => one.kind === 'scripture');
    expect(scripture?.fields).toEqual({
      citations: [
        { book: 'romans', chapter: 8, verseStart: 1, verseEnd: 1, anchorMs: 0 },
        { book: 'romans', chapter: 8, verseStart: 1, verseEnd: 1, anchorMs: 8000 },
        { book: 'john', chapter: 3, verseStart: 16, verseEnd: 16, anchorMs: 12_000 },
      ],
    });
    // Two references, not one and a repeat.
    expect(row.providerMeta).toMatchObject({ citationsDuplicated: 0, citationsUnsupported: 0 });
  });

  it('refuses a passage placed in a chapter the call was not reading', async () => {
    const job = await chaptered();
    // Asked about the first chapter, this model answers with a line of the second — a real line of
    // the teaching, and not one it was shown.
    const wandering: Generator = {
      ...neverSegments,
      name: 'wandering',
      generate: async (request) => {
        const inner = await fakeGenerator({ ...DRAFT, citations: [] }).generate(request);
        const first = request.lines[0]?.startMs === 0;
        return {
          ...inner,
          drafts: {
            ...inner.drafts,
            ...(request.kinds.includes('scripture') && first
              ? {
                  scripture: [
                    { book: 'John', chapter: 3, verseStart: 16, verseEnd: 16, anchorMs: 12_000, evidence: 'John three sixteen' },
                  ],
                }
              : {}),
          },
        };
      },
    };

    const row = await run(job, wandering);

    expect(row.status).toBe('succeeded');
    const scripture = (await items(job.recordingId)).find((one) => one.kind === 'scripture');
    expect(scripture?.fields).toEqual({ citations: [] });
    expect(row.providerMeta).toMatchObject({ citationsUnsupported: 1 });
  });

  it('regenerates scripture alone with one call per chapter and none over the whole teaching', async () => {
    const steer = 'It missed the passage the second half was built on.';
    const job = await chaptered({ payload: { kinds: ['scripture'], prompt: steer } });
    const model = fakeGenerator(DRAFT);

    const row = await run(job, model);

    expect(row.status).toBe('succeeded');
    expect(model.requests.map((one) => [one.kinds, one.lines.map((line) => line.startMs), one.steeringPrompt])).toEqual([
      [['scripture'], [0, 4000], steer],
      [['scripture'], [8000, 12_000], steer],
    ]);
    expect(row.providerMeta).toMatchObject({ generationCalls: 2 });
    // And only the kind that was asked for is written.
    expect((await items(job.recordingId)).map((one) => one.kind)).toEqual(['scripture']);
  });

  it('still reads a teaching with no chapters in one call, scripture included', async () => {
    const job = await claimedJob();
    const model = fakeGenerator(DRAFT);

    const row = await run(job, model);

    expect(model.requests.map((one) => [one.kinds, one.chapter])).toEqual([[[...REVIEW_KINDS], undefined]]);
    expect(row.providerMeta).toMatchObject({ generationCalls: 1 });
    const scripture = (await items(job.recordingId)).find((one) => one.kind === 'scripture');
    expect((scripture?.fields as { citations: unknown[] }).citations).toHaveLength(2);
  });

  // docs/project/prd.md §7 — spend is measured per job, and a job is now several calls.
  it('records what every call cost, added up, on the one job', async () => {
    const job = await chaptered();

    const row = await run(job, billing(fakeGenerator(DRAFT)));

    expect(row.status).toBe('succeeded');
    expect(row.providerMeta).toMatchObject({
      provider: 'billing',
      generationCalls: 3,
      inputTokens: 3000,
      outputTokens: 300,
      costUsd: expect.closeTo(0.03, 9),
      // One column, one id: the first call's, with the rest beside it in the log.
      requestId: 'call-1',
    });
  });

  // A chapter call that fails after earlier calls answered has still been billed for those: the
  // failed row carries what was paid, so the day's ledger and the spend ceiling count it.
  it('fails the job, writes nothing, and still records what the earlier calls cost', async () => {
    const job = await chaptered();

    const row = await run(job, billing(fakeGenerator(DRAFT), 3));

    expect(row.status).toBe('failed');
    expect(row.error).toContain('529 overloaded');
    expect(await items(job.recordingId)).toHaveLength(0);
    expect(row.providerMeta).toMatchObject({
      generationCalls: 2,
      inputTokens: 2000,
      outputTokens: 200,
      costUsd: expect.closeTo(0.02, 9),
    });
  });

  it('records no spend when the first call is the one refused', async () => {
    const job = await chaptered();

    const row = await run(job, billing(fakeGenerator(DRAFT), 1));

    expect(row.status).toBe('failed');
    expect(await items(job.recordingId)).toHaveLength(0);
    expect(row.providerMeta ?? {}).not.toHaveProperty('costUsd');
  });
});

describe('one call, two drafts', () => {
  it('writes one row per kind, carrying what the model wrote', async () => {
    const job = await claimedJob();

    const row = await run(job);
    expect(row.status).toBe('succeeded');

    const written = await items(job.recordingId);
    expect(written.map((one) => one.kind).sort()).toEqual([...REVIEW_KINDS].sort());
    expect(written.every((one) => one.status === 'draft')).toBe(true);

    const summary = written.find((one) => one.kind === 'summary');
    const metadata = written.find((one) => one.kind === 'recording_metadata');
    // Keyed by field name, which is what makes the review form a form over one row rather than a
    // column per field per artefact.
    expect(summary?.fields).toEqual({ summary: DRAFT.summary });
    expect(metadata?.fields).toEqual({ description: DRAFT.description });

    // 1.3.1 — the same run produced the citations, as structured entries rather than as prose,
    // with the book stored as the canon's identity rather than as the words the model wrote.
    const scripture = written.find((one) => one.kind === 'scripture');
    expect(scripture?.fields).toEqual({
      citations: [
        // Each carries the offset of the line that cited it ([3.7.10](docs/project/prd.md)), which
        // is what lets a chapter's scripture tab show the passages read in that chapter.
        // In the order they are cited ([3.7.12](docs/project/prd.md)), not the canon's.
        { book: 'romans', chapter: 8, verseStart: 1, verseEnd: 4, anchorMs: 8000 },
        { book: 'john', chapter: 3, verseStart: 16, verseEnd: 16, anchorMs: 12_000 },
      ],
    });
  });

  // 1.3.3 / 1.3.4 — what the model proposed and could not be stored is a number on the run that
  // proposed it, so a prompt starting to hallucinate books is visible rather than quiet.
  it('records how much of the answer was not usable on the job that produced it', async () => {
    const job = await claimedJob();

    const row = await run(job);

    expect(row.providerMeta).toMatchObject({
      citationsDropped: 1,
      citationsUnsupported: 1,
      citationsDuplicated: 1,
    });
    expect(captured.filter((line) => line.message === 'generate_draft.citations_discarded')).toEqual(
      [expect.objectContaining({ dropped: 1, unsupported: 1, duplicates: 1 })],
    );
  });

  // A passage the speaker never cited is not a citation of this teaching, however real the
  // passage. The model has to point at the line and copy the words; a proposal that cannot is
  // dropped before an admin sees it, and counted apart from the ones that were not citations at all.
  it('drops a real passage the transcript does not bear out, and counts it as unsupported', async () => {
    const job = await claimedJob();

    const row = await run(
      job,
      fakeGenerator({
        ...DRAFT,
        citations: [
          // No anchor at all.
          { book: 'Psalm', chapter: 23, evidence: 'the second chapter' },
          // An anchor that is not a line of the transcript.
          { book: 'Genesis', chapter: 1, verseStart: 1, verseEnd: 1, anchorMs: 4001, evidence: 'second chapter' },
          // A line, but words that are not said there.
          { book: 'Isaiah', chapter: 53, anchorMs: 4000, evidence: 'he was wounded for our transgressions' },
          // Said, and said there — the one that stands. Punctuation and case are not held against it.
          { book: 'Romans', chapter: 8, verseStart: 1, verseEnd: 4, anchorMs: 8000, evidence: 'romans chapter eight verses one to four.' },
        ],
      }),
    );

    expect(row.status).toBe('succeeded');
    const scripture = (await items(job.recordingId)).find((one) => one.kind === 'scripture');
    expect(scripture?.fields).toEqual({
      citations: [{ book: 'romans', chapter: 8, verseStart: 1, verseEnd: 4, anchorMs: 8000 }],
    });
    expect(row.providerMeta).toMatchObject({ citationsDropped: 0, citationsUnsupported: 3 });
  });

  // 1.3.5 — the item still arrives, so an admin confirms "none" rather than the draft never
  // showing up, and so Task 2.2's add control has something to act on.
  it('writes a scripture draft holding an empty list when the machine finds none', async () => {
    const job = await claimedJob();

    await run(job, fakeGenerator({ ...DRAFT, citations: [] }));

    const scripture = (await items(job.recordingId)).find((one) => one.kind === 'scripture');
    expect(scripture).toBeDefined();
    expect(scripture?.status).toBe('draft');
    expect(scripture?.fields).toEqual({ citations: [] });
  });

  // 1.3.2 — the structure was required, so an answer that is not one fails the step and leaves
  // nothing behind. Nothing partial: not the summary either, which came back perfectly well.
  it('fails the job and writes nothing when a list-shaped field comes back as prose', async () => {
    const job = await claimedJob();
    const prose: Generator = {
      ...neverSegments,
      name: 'prose',
      generate: async () => ({
        drafts: {
          summary: DRAFT.summary,
          recording_metadata: DRAFT.description,
          scripture: 'Romans 8:1-4 and John 3:16',
        },
        promptVersion: 'draft-1',
        spend: {
          model: 'prose',
          modelVersion: 'prose-1',
          inputTokens: 0,
          outputTokens: 0,
          costUsd: 0,
          requestId: 'prose-1',
        },
      }),
    };

    const row = await run(job, prose);

    expect(row.status).toBe('failed');
    expect(row.error).toContain('list of citations');
    expect(await items(job.recordingId)).toHaveLength(0);
  });

  it('makes exactly one provider call for both artefacts', async () => {
    const model = fakeGenerator(DRAFT);
    await run(await claimedJob(), model);

    // The cost and consistency decision, at the seam it is actually taken: one request carrying the
    // transcript, not one per artefact.
    expect(model.requests).toHaveLength(1);
    expect([...(model.requests[0]?.kinds ?? [])].sort()).toEqual([...REVIEW_KINDS].sort());
  });

  it('hands the provider the transcript joined from the segment rows, in playback order', async () => {
    const model = fakeGenerator(DRAFT);
    const job = await claimedJob({ segments: ['First sentence.', 'Second sentence.', 'Third.'] });

    await run(job, model);

    // There is no concatenated copy to read — Story 2 Ticket 03 deliberately did not write one, so
    // the join is what the handler does and the order is the one `listSegments` decided.
    // The offsets travel with the words now ([3.7.10](docs/project/prd.md)), so the handler hands
    // over the lines and the prompt is what joins them — which is why this asserts the lines.
    expect(model.requests[0]?.lines.map((one) => one.text)).toEqual([
      'First sentence.',
      'Second sentence.',
      'Third.',
    ]);
    expect(model.requests[0]?.title).toBe(`Teaching ${recordings}`);
  });

  it('records the model, its version and the prompt version on every row', async () => {
    const job = await claimedJob();
    await run(job);

    for (const one of await items(job.recordingId)) {
      const provenance = one.provenance as ReviewProvenance;
      // docs/project/prd.md 4.17.5: which model, which version, which prompt version — present and
      // non-empty on both rows, or an admin comparing two drafts has nothing to compare.
      expect(provenance.model).not.toBe('');
      expect(provenance.modelVersion).not.toBe('');
      expect(provenance.promptVersion).not.toBe('');
    }
  });

  it('records per field that it was AI-suggested and that no admin has touched it', async () => {
    const job = await claimedJob();
    await run(job);

    const written = await items(job.recordingId);
    const summary = written.find((one) => one.kind === 'summary')?.provenance as ReviewProvenance;
    const metadata = written.find((one) => one.kind === 'recording_metadata')
      ?.provenance as ReviewProvenance;

    expect(summary.fields['summary']).toEqual({ aiSuggested: true, editedByAdmin: false });
    expect(metadata.fields['description']).toEqual({ aiSuggested: true, editedByAdmin: false });
    expect(summary.steeringPrompt).toBeNull();
  });

  it('records what the job cost, in the shape transcribe already uses', async () => {
    const job = await claimedJob();
    const row = await run(job);

    // docs/project/prd.md §7 wants spend measured rather than estimated, per job.
    expect(row.providerMeta).toMatchObject({
      model: 'fake',
      modelVersion: 'fake-1',
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
    });
    expect(row.providerMeta).toHaveProperty('requestId');
    expect(row.providerMeta).toHaveProperty('promptVersion');
    // The last stub is gone, so no succeeded row in this ledger marks itself as one.
    expect(row.providerMeta).not.toHaveProperty('stub');
  });
});

describe('nothing it writes is member-visible', () => {
  it('creates no summary, leaves the description alone and leaves published_at null', async () => {
    const job = await claimedJob();
    await run(job);

    // The whole of docs/project/prd.md 3.21.2.2 and 3.6.2: generation proposes, and an admin is
    // the only thing that makes anything visible. Two rows waiting, and not one member-readable
    // byte written.
    expect(await findSummaryByRecording(job.recordingId, handle)).toBeNull();
    const recording = await findRecordingById(job.recordingId, handle);
    expect(recording?.description).toBeNull();
    expect(recording?.publishedAt).toBeNull();
  });

  // 1.3.6 — the citations are a *proposal*. No reference row exists until an admin approves the
  // list, so there is nothing for the member surface to read however the recording is published.
  it('writes no scripture reference, so nothing a member can reach exists yet', async () => {
    const job = await claimedJob();
    await run(job);

    const rows = await sql`
      select count(*)::int as count from scripture_reference where recording_id = ${job.recordingId}
    `;
    expect(rows[0]?.['count']).toBe(0);
  });
});

describe('running it twice', () => {
  it('leaves one draft per kind, not two', async () => {
    const job = await claimedJob();

    // Dispatch is at-least-once: the startup sweep and the panel's re-run both call this again on
    // the same recording, so the write has to be a replace rather than an append.
    await run(job);
    await run(job);

    const written = await items(job.recordingId);
    expect(written).toHaveLength(REVIEW_KINDS.length);
  });

  it('never touches a closed item, so the audit trail survives a regeneration', async () => {
    const job = await claimedJob();
    await run(job);

    const [first] = await items(job.recordingId);
    const closedId = first?.id ?? '';
    await sql`update review_item set status = 'discarded' where id = ${closedId}`;

    await run(job);

    const written = await items(job.recordingId);
    // The closed one stays, and a fresh draft of that kind is written beside it — which is what
    // makes "the row remains the record of what was rejected" true rather than intended.
    expect(written.filter((one) => one.status === 'discarded')).toHaveLength(1);
    expect(written.filter((one) => one.status === 'draft')).toHaveLength(REVIEW_KINDS.length);
    expect(written.some((one) => one.id === closedId)).toBe(true);
  });
});

describe('what a payload asks for', () => {
  it('generates only the kind it names, and leaves the other kind’s draft alone', async () => {
    const first = await claimedJob();
    await run(first);
    const before = await items(first.recordingId);
    const untouched = before.find((one) => one.kind === 'recording_metadata');

    // A steered regeneration of one kind — the shape the regenerate route enqueues.
    const second = await enqueueJob(
      {
        recordingId: first.recordingId,
        step: 'generate_draft',
        correlationId: 'a-regeneration',
        payload: { kinds: ['summary'], prompt: 'Say more about the second half.' },
      },
      handle,
    );
    const model = fakeGenerator(DRAFT);
    await run({ ...second, status: 'running' }, model);

    expect(model.requests[0]?.kinds).toEqual(['summary']);
    expect(model.requests[0]?.steeringPrompt).toBe('Say more about the second half.');

    const after = await items(first.recordingId);
    expect(after.filter((one) => one.kind === 'summary')).toHaveLength(1);
    // The other kind's draft is the same row it was: a regeneration of one artefact is not a
    // regeneration of the other.
    expect(after.find((one) => one.kind === 'recording_metadata')?.id).toBe(untouched?.id);
  });

  it('records the steering sentence on the new item, so an admin can see what they asked for', async () => {
    const job = await claimedJob({
      payload: { kinds: ['summary'], prompt: 'It missed the point about the second half.' },
    });

    await run(job);

    const [written] = await items(job.recordingId);
    expect((written?.provenance as ReviewProvenance).steeringPrompt).toBe(
      'It missed the point about the second half.',
    );
  });

  // 2.3.2 — an admin asking for the scripture again steers the call that produces it, and the
  // replacement draft says what they steered it with.
  it('carries a scripture-only steer to the provider and records it on the replacement draft', async () => {
    const steer = 'It missed the passage the whole teaching was built on.';
    const first = await claimedJob();
    await run(first);
    const summaryBefore = (await items(first.recordingId)).find((one) => one.kind === 'summary');

    const again = await enqueueJob(
      {
        recordingId: first.recordingId,
        step: 'generate_draft',
        correlationId: 'scripture-again',
        payload: { kinds: ['scripture'], prompt: steer },
      },
      handle,
    );
    const model = fakeGenerator(DRAFT);
    await run({ ...again, status: 'running' }, model);

    // The sentence reaches the provider call, in the same request the transcript does.
    expect(model.requests).toHaveLength(1);
    expect(model.requests[0]?.kinds).toEqual(['scripture']);
    expect(model.requests[0]?.steeringPrompt).toBe(steer);

    const after = await items(first.recordingId);
    const scripture = after.find((one) => one.kind === 'scripture');
    expect((scripture?.provenance as ReviewProvenance).steeringPrompt).toBe(steer);
    // And the summary is the row it was: asking for scripture again is not asking for the summary.
    expect(after.find((one) => one.kind === 'summary')?.id).toBe(summaryBefore?.id);
  });

  it('generates both kinds when there is no payload, which is every chained job', async () => {
    const job = await claimedJob();
    await run(job);
    expect(await items(job.recordingId)).toHaveLength(REVIEW_KINDS.length);
  });
});

describe('what it refuses to generate from', () => {
  it('fails the job naming the missing transcript rather than drafting from nothing', async () => {
    const job = await claimedJob({ transcript: false });

    const row = await run(job);

    expect(row.status).toBe('failed');
    expect(row.error).toContain('no transcript');
    expect(await items(job.recordingId)).toHaveLength(0);
  });

  it('fails the job with the provider’s reason when the provider refuses', async () => {
    const job = await claimedJob();
    const refusing: Generator = {
      ...neverSegments,
      name: 'refusing',
      generate: () => Promise.reject(new GenerationError('the model answered without calling the tool')),
    };

    const row = await run(job, refusing);

    // The same failure shape a bad ASR response already has: readable on /admin/pipeline with its
    // reason, and re-runnable from there.
    expect(row.status).toBe('failed');
    expect(row.error).toContain('without calling the tool');
    expect(await items(job.recordingId)).toHaveLength(0);
  });

  // 1.3.8 — a provider that never answers is the same event as one that refuses: the job fails
  // with a reason an operator reads off the panel, and no partial draft is left behind.
  it('fails the job with the provider’s reason when the provider times out', async () => {
    const job = await claimedJob();
    const silent: Generator = {
      ...neverSegments,
      name: 'silent',
      generate: () =>
        Promise.reject(new GenerationError('the generation provider did not answer within 10 minutes')),
    };

    const row = await run(job, silent);

    expect(row.status).toBe('failed');
    expect(row.error).toContain('did not answer');
    expect(await items(job.recordingId)).toHaveLength(0);
  });
});

describe('what it says happened', () => {
  it('puts both drafts in the queue read, which is one query over one column', async () => {
    const job = await claimedJob();
    await run(job);

    const pending = (await listPendingReviews(handle)).filter(
      (one) => one.recordingId === job.recordingId,
    );
    expect(pending.map((one) => one.kind).sort()).toEqual([...REVIEW_KINDS].sort());
    expect(pending[0]?.recordingTitle).toBe(`Teaching ${recordings}`);
  });

  it('emits a domain event nothing subscribes to, and logs it', async () => {
    const job = await claimedJob();
    await run(job);

    // core-listening scope tdd § Extension points: §3.17's notifications fan
    // out from this exact event. Nothing consumes it, and no notification row exists — the only
    // sink is the logger, and this is what makes the seam real rather than described.
    const events = captured.filter((line) => line.message === DOMAIN_EVENT_MESSAGE);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      event: 'draft_generated',
      recordingId: job.recordingId,
      correlationId: job.correlationId,
    });
    expect([...((events[0]?.['kinds'] as ReviewKind[]) ?? [])].sort()).toEqual(
      [...REVIEW_KINDS].sort(),
    );
  });
});

/**
 * **The passage is held before an admin opens the item**
 * (scope plan 3.2.3–
 * scope plan 3.2.5).
 *
 * The source is handed in exactly as the generator is, so nothing here reaches a Bible API — and
 * the cache is the real table, because the whole of 3.2.3 is that a row is there afterwards.
 */
describe('the verses of what it drafted', () => {
  /** Every verse held for a teaching's chapters, whatever translation the run was configured with. */
  async function heldVerses(): Promise<{ book: string; chapter: number; verse: number; text: string }[]> {
    return (await sql`
      select book, chapter, verse, text from verse_text order by book, chapter, verse
    `) as unknown as { book: string; chapter: number; verse: number; text: string }[];
  }

  beforeEach(async () => {
    await sql`delete from verse_text`;
  });

  it('resolves every citation it produced, so the text is held before the item is opened', async () => {
    const job = await claimedJob();

    const row = await run(job);
    expect(row.status).toBe('succeeded');

    // The two that survived the canon check, and every verse of each of them.
    const held = await heldVerses();
    expect(held.filter((one) => one.book === 'john' && one.chapter === 3).map((one) => one.verse)).toEqual([16]);
    expect(held.filter((one) => one.book === 'romans' && one.chapter === 8).map((one) => one.verse)).toEqual([1, 2, 3, 4]);
    expect(held.every((one) => one.text.trim() !== '')).toBe(true);

    // And nothing was held for the proposal that was dropped, because it is not a citation.
    expect(held.some((one) => one.book === 'hezekiah')).toBe(false);
  });

  // 3.2.4 — the deliberate exception to the halt-on-failure rule. Verse text is a convenience on
  // top of the artefact, and the artefact is the citation.
  it('succeeds with the citations in place when the verse source fails', async () => {
    const job = await claimedJob();

    const row = await run(job, undefined, {
      name: 'down',
      readPassage: async () => {
        throw new Error('the verse source is unreachable');
      },
    });

    expect(row.status).toBe('succeeded');
    const scripture = (await items(job.recordingId)).find((one) => one.kind === 'scripture');
    expect(scripture?.fields).toEqual({
      citations: [
        // Each carries the offset of the line that cited it ([3.7.10](docs/project/prd.md)), which
        // is what lets a chapter's scripture tab show the passages read in that chapter.
        // In the order they are cited ([3.7.12](docs/project/prd.md)), not the canon's.
        { book: 'romans', chapter: 8, verseStart: 1, verseEnd: 4, anchorMs: 8000 },
        { book: 'john', chapter: 3, verseStart: 16, verseEnd: 16, anchorMs: 12_000 },
      ],
    });
    // The reference is marked as having no text yet by there being none — which is the same state
    // the review form and the member surface already render a quiet line for.
    expect(await heldVerses()).toEqual([]);
  });

  it('succeeds when the source simply has no text for the passage', async () => {
    const job = await claimedJob();

    const row = await run(job, undefined, {
      name: 'silent',
      readPassage: async () => ({ verses: [], requestId: null }),
    });

    expect(row.status).toBe('succeeded');
    expect(await heldVerses()).toEqual([]);
    expect(row.providerMeta).toMatchObject({ versesFetched: 0, versesHeld: 0 });
  });

  // 3.2.5 — what the lookups cost, on the job that caused them. A free source spends nothing and
  // is recorded as spending nothing; what is worth counting is the calls it did not have to make.
  it('records how many verses were fetched, how many were held, and the source’s own call id', async () => {
    const first = await claimedJob();
    const firstRow = await run(first);

    expect(firstRow.providerMeta).toMatchObject({
      versesFetched: 5,
      versesHeld: 0,
      verseSourceRequestId: expect.stringContaining('call-'),
    });

    // A second teaching citing the same passages: every verse is already held, so nothing is
    // fetched and there is no call to identify.
    const second = await claimedJob();
    const secondRow = await run(second);

    expect(secondRow.providerMeta).toMatchObject({
      versesFetched: 0,
      versesHeld: 5,
      verseSourceRequestId: null,
    });
  });
});

/**
 * **The draft tells the admins** ([3.17.10](docs/project/prd.md)) — the worker's one notification,
 * driven through the handler so the row is proved to arrive *after* the drafts it is about.
 */
describe('a draft waiting on an admin', () => {
  async function account(role: 'admin' | 'member'): Promise<string> {
    const row = await insertUser(
      {
        email: `${role}-live-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}@example.test`,
        passwordHash: 'not-a-hash',
        displayName: role,
        role: ROLE[role],
      },
      handle,
    );
    return row.id;
  }

  /**
   * **Raises no notice** — the operator took pipeline updates out of the bell. The drafts land in
   * the review queue and the pipeline view says the step ran; nobody's inbox is written to.
   */
  it('writes no notice to anybody, admin or member', async () => {
    const admin = await account('admin');
    const member = await account('member');
    const job = await claimedJob();

    const row = await run(job);
    expect(row.status).toBe('succeeded');
    expect(await items(job.recordingId)).toHaveLength(REVIEW_KINDS.length);

    for (const userId of [admin, member]) {
      const notices = await sql`
        select kind::text as kind from notification where user_id = ${userId} and recording_id = ${job.recordingId}
      `;
      expect(notices).toEqual([]);
    }
    expect(captured.find((line) => line.message === 'notification.raised')).toBeUndefined();
  });
});
