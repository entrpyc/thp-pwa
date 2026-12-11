import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  findRecordingById,
  findTranscriptByRecording,
  listChapters,
  listSegments,
  listVisibleRecordings,
  type ChapterRow,
} from '@thp/db';
import { REVIEW_KINDS, type ProposedCitation, type ReviewKind } from '@thp/shared';
import {
  buildGenerator,
  readGenerateProvider,
  type GenerationRequest,
  type GenerationSpend,
  type TranscriptLine,
} from '../generate';
import { CHAPTERED_KINDS, chapterLines } from '../generate-draft';
import { readProposedCitations } from '../scripture-draft';
import {
  comparePassages,
  diagnoseProposals,
  formatKey,
  type ProposalDiagnosis,
  type ProposalOutcome,
} from '../scripture-measure';

/**
 * **Measure how scripture is found, on a real teaching** — `npm run measure:scripture`.
 *
 * Takes a recording that is already in the database, reads its transcript and chapters as the
 * `generate_draft` step reads them, and asks the configured generator for the citations twice:
 *
 * - **whole** — one call over the whole transcript, asking for the summary, the description and
 *   the scripture together: how production asked before scripture was read by chapter, and how it
 *   still asks for a teaching with no chapters.
 * - **chapters** — one call per chapter, each given only that chapter's lines and asking for what
 *   `generate-draft.ts` asks a chapter for (the scripture and the mind map): how production asks
 *   for a teaching that has chapters. `--scripture-only` asks each chapter for the scripture alone.
 *
 * For every call it keeps the exact request body that was sent and the raw response that came
 * back, then runs each answer through the same `resolveProposedCitations` the worker uses and
 * writes what became of every proposal: kept, dropped by the canon, unsupported by the transcript
 * (and on which rule, and whether the evidence was elsewhere in the transcript after all), or a
 * duplicate. A person then reads `report.md` beside `transcript.txt` and decides what is true.
 *
 * **It writes nothing to the database.** No job, no review item, no reference — the output is a
 * directory of files under `.tmp/`, which the repository ignores, because a transcript of a real
 * teaching is not something to commit.
 *
 * **It spends.** Each run is real calls to the generation provider, and the total is printed at
 * the end and written into the report. It refuses to run against the fake generator: numbers from
 * a scripted answer measure the script. With `THP_MOCK_EXTERNAL=true` in `.env` (the development
 * default) the fake is what is configured, so a real run has to be asked for on the command line,
 * where the shell's value wins over the file's:
 *
 * ```
 * THP_MOCK_EXTERNAL=false npm run measure:scripture -- <recording-id>
 * ```
 *
 * `--list` prints the recordings there are to measure and spends nothing. `--only whole` or
 * `--only chapters` runs one of the two.
 */

interface Arguments {
  readonly list: boolean;
  readonly recordingId: string | null;
  readonly only: 'whole' | 'chapters' | null;
  readonly scriptureOnly: boolean;
  readonly out: string | null;
}

function readArguments(argv: readonly string[]): Arguments {
  let list = false;
  let recordingId: string | null = null;
  let only: Arguments['only'] = null;
  let scriptureOnly = false;
  let out: string | null = null;
  for (let index = 0; index < argv.length; index += 1) {
    const one = argv[index] ?? '';
    if (one === '--list') list = true;
    else if (one === '--scripture-only') scriptureOnly = true;
    else if (one === '--only') {
      const value = argv[(index += 1)];
      if (value !== 'whole' && value !== 'chapters') throw new Error('--only takes "whole" or "chapters".');
      only = value;
    } else if (one === '--out') {
      out = argv[(index += 1)] ?? null;
      if (out === null) throw new Error('--out takes a directory.');
    } else if (one.startsWith('--')) throw new Error(`Unknown option ${one}.`);
    else recordingId = one;
  }
  return { list, recordingId, only, scriptureOnly, out };
}

/** One exchange with the provider, exactly as it went over the wire, minus the credentials. */
interface CapturedCall {
  readonly label: string;
  /** The request body, parsed so it is readable. Headers are never captured: one of them is the key. */
  readonly request: unknown;
  readonly status: number;
  /** The response body as it arrived, unparsed. */
  readonly response: string;
  readonly elapsedMs: number;
}

/**
 * **Record what is sent and what comes back**, without naming who it is sent to.
 *
 * The port hands back a parsed answer and five numbers; the request body and the raw response stay
 * inside the adapter. Rather than open the adapter for a measurement — or name a provider here,
 * which tools/generate-boundary.ts refuses — the process's `fetch` is wrapped *before* the
 * generator is built, so whichever adapter is configured calls through this. Only calls made while
 * a label is set are recorded, so nothing else in the process that happens to fetch is mistaken
 * for a generation.
 */
function captureFetch(): { calls: CapturedCall[]; during<T>(label: string, work: () => Promise<T>): Promise<T> } {
  const calls: CapturedCall[] = [];
  let current: string | null = null;
  const real = globalThis.fetch;

  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const label = current;
    const started = Date.now();
    const response = await real(input, init);
    if (label === null) return response;
    const body = await response.clone().text();
    let request: unknown = init?.body ?? null;
    if (typeof request === 'string') {
      try {
        request = JSON.parse(request);
      } catch {
        // Kept as the string it was: a body that is not JSON is still what was sent.
      }
    }
    calls.push({ label, request, status: response.status, response: body, elapsedMs: Date.now() - started });
    return response;
  }) as typeof fetch;

  return {
    calls,
    async during(label, work) {
      current = label;
      try {
        return await work();
      } finally {
        current = null;
      }
    },
  };
}

interface CallReport {
  readonly label: string;
  /** The chapter this call read, or `null` for the whole-teaching call. */
  readonly chapter: { readonly position: number; readonly title: string; readonly startMs: number } | null;
  readonly lines: number;
  readonly kinds: readonly ReviewKind[];
  readonly spend: GenerationSpend | null;
  readonly elapsedMs: number | null;
  readonly failure: string | null;
  readonly diagnosis: ProposalDiagnosis | null;
}

async function main(): Promise<void> {
  const args = readArguments(process.argv.slice(2));

  if (args.list) {
    await listRecordings();
    return;
  }
  if (args.recordingId === null) {
    throw new Error(
      'Give a recording id: npm run measure:scripture -- <recording-id>. `--list` shows the ones there are.',
    );
  }

  const recording = await findRecordingById(args.recordingId);
  if (!recording) throw new Error(`There is no recording ${args.recordingId}.`);
  const transcript = await findTranscriptByRecording(recording.id);
  if (!transcript) throw new Error(`Recording ${recording.id} has no transcript.`);
  const segments = await listSegments(transcript.id);
  if (segments.length === 0) throw new Error(`The transcript of recording ${recording.id} has no segments.`);
  const lines: TranscriptLine[] = segments.map((one) => ({ startMs: one.startMs, text: one.text }));
  const chapters = await listChapters(recording.id);

  if (readGenerateProvider() === 'fake') {
    throw new Error(
      'The configured generator is the fake, so there is nothing real to measure. ' +
        'Run it as: THP_MOCK_EXTERNAL=false npm run measure:scripture -- <recording-id> ' +
        '(with GENERATE_PROVIDER and GENERATE_API_KEY set in .env). That spends real money.',
    );
  }

  // Wrapped before the generator exists, because the adapter takes hold of `fetch` when it is built.
  const capture = captureFetch();
  const model = buildGenerator();

  const out = resolve(
    args.out ??
      join('.tmp', 'scripture-measure', recording.id, new Date().toISOString().replace(/[:.]/g, '-')),
  );
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'transcript.txt'), renderForReading(lines, chapters));

  console.log(`"${recording.title}" (${recording.id})`);
  console.log(`${lines.length} transcript line(s), ${chapters.length} chapter(s). Writing to ${out}`);

  const reports: CallReport[] = [];

  /** One call, captured, diagnosed and written down whether it answered or not. */
  const ask = async (
    label: string,
    request: GenerationRequest,
    chapter: CallReport['chapter'],
  ): Promise<void> => {
    const before = capture.calls.length;
    let report: CallReport;
    try {
      const result = await capture.during(label, () => model.generate(request));
      const proposed: ProposedCitation[] = readProposedCitations(result.drafts['scripture']);
      report = {
        label,
        chapter,
        lines: request.lines.length,
        kinds: request.kinds,
        spend: result.spend,
        elapsedMs: capture.calls[before]?.elapsedMs ?? null,
        failure: null,
        diagnosis: diagnoseProposals(proposed, request.lines, lines),
      };
    } catch (cause) {
      report = {
        label,
        chapter,
        lines: request.lines.length,
        kinds: request.kinds,
        spend: null,
        elapsedMs: capture.calls[before]?.elapsedMs ?? null,
        failure: cause instanceof Error ? cause.message : String(cause),
        diagnosis: null,
      };
    }
    reports.push(report);

    // Written as each call returns, so a run that stops half-way has still kept what it paid for.
    const exchange = capture.calls[before];
    if (exchange !== undefined) {
      writeFileSync(join(out, `${label}.request.json`), `${JSON.stringify(exchange.request, null, 2)}\n`);
      writeFileSync(join(out, `${label}.response.json`), exchange.response);
    }
    const d = report.diagnosis;
    console.log(
      report.failure !== null
        ? `  ${label}: FAILED — ${report.failure}`
        : `  ${label}: ${d?.proposed ?? 0} proposed, ${d?.kept ?? 0} kept, ${d?.dropped ?? 0} dropped, ` +
            `${d?.unsupported ?? 0} unsupported, ${d?.duplicates ?? 0} duplicate(s); ` +
            `${report.spend?.inputTokens ?? 0} in / ${report.spend?.outputTokens ?? 0} out, ` +
            `$${(report.spend?.costUsd ?? 0).toFixed(6)}`,
    );
  };

  if (args.only !== 'chapters') {
    // The whole-transcript call as it was before scripture was read by chapter: everything, less
    // the map when there are chapters to build the map on.
    const kinds = chapters.length > 0 ? REVIEW_KINDS.filter((kind) => kind !== 'mind_map') : [...REVIEW_KINDS];
    await ask('whole', { title: recording.title, lines, kinds, steeringPrompt: null }, null);
  }

  if (args.only !== 'whole') {
    if (chapters.length === 0) {
      console.log('  chapters: this teaching has no chapters, so there is no per-chapter run to make.');
    }
    for (const [index, chapter] of chapters.entries()) {
      await ask(
        `chapter-${String(index + 1).padStart(2, '0')}`,
        {
          title: recording.title,
          lines: chapterLines(lines, chapter, chapters[index + 1] ?? null),
          // What the step asks a chapter for, in the step's own order.
          kinds: args.scriptureOnly ? ['scripture'] : REVIEW_KINDS.filter((kind) => CHAPTERED_KINDS.includes(kind)),
          steeringPrompt: null,
          chapter: { title: chapter.title, summary: chapter.summary },
        },
        { position: index + 1, title: chapter.title, startMs: chapter.startMs },
      );
    }
  }

  const summary = summarise(reports);
  writeFileSync(
    join(out, 'outcome.json'),
    `${JSON.stringify({ recording: { id: recording.id, title: recording.title }, generator: model.name, summary, calls: reports }, null, 2)}\n`,
  );
  writeFileSync(join(out, 'report.md'), renderReport(recording.title, recording.id, model.name, lines, chapters, reports, summary));

  console.log(
    `\nSpent $${summary.costUsd.toFixed(6)} over ${summary.calls} call(s) ` +
      `(${summary.inputTokens} input, ${summary.outputTokens} output token(s)). Read ${join(out, 'report.md')}`,
  );
}

interface RunTotals {
  readonly calls: number;
  readonly failed: number;
  readonly proposed: number;
  readonly kept: number;
  readonly dropped: number;
  readonly unsupported: number;
  readonly duplicates: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number;
  /** Distinct passages kept, across every call of the run. */
  readonly passages: readonly string[];
}

function totalsOf(reports: readonly CallReport[]): RunTotals {
  const sum = (pick: (one: CallReport) => number) => reports.reduce((total, one) => total + pick(one), 0);
  return {
    calls: reports.length,
    failed: reports.filter((one) => one.failure !== null).length,
    proposed: sum((one) => one.diagnosis?.proposed ?? 0),
    kept: sum((one) => one.diagnosis?.kept ?? 0),
    dropped: sum((one) => one.diagnosis?.dropped ?? 0),
    unsupported: sum((one) => one.diagnosis?.unsupported ?? 0),
    duplicates: sum((one) => one.diagnosis?.duplicates ?? 0),
    inputTokens: sum((one) => one.spend?.inputTokens ?? 0),
    outputTokens: sum((one) => one.spend?.outputTokens ?? 0),
    costUsd: Number(sum((one) => one.spend?.costUsd ?? 0).toFixed(6)),
    passages: [...new Set(reports.flatMap((one) => one.diagnosis?.keptKeys ?? []))],
  };
}

function summarise(reports: readonly CallReport[]) {
  const whole = totalsOf(reports.filter((one) => one.chapter === null));
  const perChapter = totalsOf(reports.filter((one) => one.chapter !== null));
  const compared = comparePassages(whole.passages, perChapter.passages);
  return {
    calls: reports.length,
    inputTokens: whole.inputTokens + perChapter.inputTokens,
    outputTokens: whole.outputTokens + perChapter.outputTokens,
    costUsd: Number((whole.costUsd + perChapter.costUsd).toFixed(6)),
    whole,
    perChapter,
    // `kept` per chapter counts a passage once per chapter it was kept in; this is how many of
    // those are a passage another chapter also kept — what a per-teaching dedupe would discard.
    perChapterRepeatsAcrossChapters: perChapter.kept - perChapter.passages.length,
    passagesInBoth: compared.both.map(formatKey),
    passagesOnlyWhole: compared.onlyA.map(formatKey),
    passagesOnlyPerChapter: compared.onlyB.map(formatKey),
  };
}

function clock(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const pad = (value: number) => String(value).padStart(2, '0');
  const hours = Math.floor(seconds / 3600);
  return `${hours > 0 ? `${hours}:` : ''}${pad(Math.floor((seconds % 3600) / 60))}:${pad(seconds % 60)}`;
}

/** The transcript for a person: the offsets the model saw, a clock beside them, chapters marked. */
function renderForReading(lines: readonly TranscriptLine[], chapters: readonly ChapterRow[]): string {
  const startsAt = new Map(chapters.map((chapter, index) => [chapter.startMs, { chapter, index }] as const));
  const out: string[] = [];
  for (const line of lines) {
    const opening = startsAt.get(line.startMs);
    if (opening !== undefined) {
      out.push('', `===== Chapter ${opening.index + 1}: ${opening.chapter.title} (${clock(line.startMs)}) =====`, '');
    }
    out.push(`[${line.startMs}] ${clock(line.startMs)}  ${line.text}`);
  }
  return `${out.join('\n')}\n`;
}

function chapterOf(chapters: readonly ChapterRow[], ms: number): string {
  let found: string | null = null;
  chapters.forEach((chapter, index) => {
    if (chapter.startMs <= ms) found = `ch ${index + 1}`;
  });
  return found ?? '—';
}

function describe(one: ProposalOutcome, chapters: readonly ChapterRow[]): string[] {
  const p = one.proposed;
  const verses =
    p.verseStart == null ? '' : `:${p.verseStart}${p.verseEnd != null && p.verseEnd !== p.verseStart ? `–${p.verseEnd}` : ''}`;
  const wrote = `${p.book} ${Number.isNaN(p.chapter) ? '?' : p.chapter}${verses}`;
  const anchor = typeof p.anchorMs === 'number' ? `[${p.anchorMs}] ${clock(p.anchorMs)} ${chapterOf(chapters, p.anchorMs)}` : 'no anchor';
  const head = `- **${one.passage ?? wrote}**${one.passage !== null && one.passage !== wrote ? ` (model wrote “${wrote}”)` : ''} — ${anchor}`;
  const out = [head, `  - evidence: “${p.evidence ?? ''}”`];

  if (one.verdict === 'dropped') out.push(`  - dropped: ${one.problem}`);
  if (one.verdict === 'unsupported') {
    let why: string = one.unsupportedReason ?? '';
    if (one.unsupportedReason === 'anchor-not-a-line' && one.nearestLine !== null) {
      why += ` (nearest line is [${one.nearestLine.startMs}], ${one.nearestLine.offByMs} ms away)`;
    }
    if (one.evidenceInTranscript === false) why += '; the evidence is nowhere in the transcript';
    else if (one.evidenceFoundLinesAway !== null) why += `; the evidence is in the transcript ${one.evidenceFoundLinesAway} line(s) from the anchor`;
    else if (one.evidenceInTranscript === true) why += '; the evidence is in the transcript';
    out.push(`  - unsupported: ${why}`);
  }
  for (const line of one.context) out.push(`  - \`[${line.startMs}]\` ${line.text}`);
  return out;
}

function renderReport(
  title: string,
  recordingId: string,
  generatorName: string,
  lines: readonly TranscriptLine[],
  chapters: readonly ChapterRow[],
  reports: readonly CallReport[],
  summary: ReturnType<typeof summarise>,
): string {
  const out: string[] = [
    `# Scripture measurement — ${title}`,
    '',
    `Recording \`${recordingId}\`, generator \`${generatorName}\`, ${lines.length} transcript lines, ${chapters.length} chapters.`,
    '',
    '| run | calls | failed | proposed | kept | dropped (canon) | unsupported (transcript) | duplicates | distinct passages | input tokens | output tokens | cost USD |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|',
  ];
  for (const [name, run] of [['whole', summary.whole], ['per chapter', summary.perChapter]] as const) {
    out.push(
      `| ${name} | ${run.calls} | ${run.failed} | ${run.proposed} | ${run.kept} | ${run.dropped} | ${run.unsupported} | ${run.duplicates} | ${run.passages.length} | ${run.inputTokens} | ${run.outputTokens} | ${run.costUsd.toFixed(6)} |`,
    );
  }
  out.push(
    '',
    `Total spent: $${summary.costUsd.toFixed(6)} over ${summary.calls} calls.`,
    '',
    `Per-chapter keeps that repeat a passage another chapter also kept: ${summary.perChapterRepeatsAcrossChapters}.`,
    '',
    `Kept by both runs (${summary.passagesInBoth.length}): ${summary.passagesInBoth.join(', ') || '—'}`,
    '',
    `Kept only by the whole-transcript run (${summary.passagesOnlyWhole.length}): ${summary.passagesOnlyWhole.join(', ') || '—'}`,
    '',
    `Kept only by the per-chapter run (${summary.passagesOnlyPerChapter.length}): ${summary.passagesOnlyPerChapter.join(', ') || '—'}`,
    '',
  );

  for (const report of reports) {
    const heading =
      report.chapter === null
        ? 'Whole transcript'
        : `Chapter ${report.chapter.position}: ${report.chapter.title} (${clock(report.chapter.startMs)})`;
    out.push(`## ${heading}`, '');
    if (report.failure !== null) {
      out.push(`**Failed:** ${report.failure}`, '');
      continue;
    }
    const d = report.diagnosis;
    if (d === null) continue;
    out.push(
      `${report.lines} lines sent, kinds: ${report.kinds.join(', ')}. ${d.proposed} proposed: ${d.kept} kept, ${d.dropped} dropped, ${d.unsupported} unsupported, ${d.duplicates} duplicates.`,
      '',
    );
    for (const verdict of ['kept', 'unsupported', 'dropped', 'duplicate'] as const) {
      const some = d.outcomes.filter((one) => one.verdict === verdict);
      if (some.length === 0) continue;
      out.push(`### ${verdict} (${some.length})`, '');
      for (const one of some) out.push(...describe(one, chapters));
      out.push('');
    }
  }
  return `${out.join('\n')}\n`;
}

/** What there is to measure, with enough beside each to choose two. Spends nothing. */
async function listRecordings(): Promise<void> {
  const recordings = await listVisibleRecordings({ includeUnpublished: true });
  if (recordings.length === 0) {
    console.log('There are no recordings in this database.');
    return;
  }
  for (const recording of recordings) {
    const transcript = await findTranscriptByRecording(recording.id);
    const segments = transcript ? await listSegments(transcript.id) : [];
    const chapters = await listChapters(recording.id);
    const last = segments[segments.length - 1];
    console.log(
      `${recording.id}  ${last ? clock(last.startMs) : '--:--'}  ${segments.length} line(s)  ` +
        `${chapters.length} chapter(s)  "${recording.title}"`,
    );
  }
}

main().then(
  () => process.exit(0),
  (cause: unknown) => {
    console.error(cause instanceof Error ? cause.message : String(cause));
    process.exit(1);
  },
);
