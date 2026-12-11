import {
  findRecordingById,
  findTranscriptByRecording,
  listChapters,
  listSegments,
  replaceOpenDrafts,
  type ChapterRow,
  type Executor,
  type JobRow,
  type NewReviewItem,
  type ProviderMeta,
} from '@thp/db';
import {
  REVIEW_FIELD,
  REVIEW_KINDS,
  isReviewKind,
  MAX_STEERING_PROMPT_LENGTH,
  type FieldProvenance,
  type ReviewKind,
  type ReviewProvenance,
  type DraftedCitation,
  type MindMapNode,
  type ScriptureCitation,
} from '@thp/shared';
import { resolvePassages, type BibleSource } from '@thp/bible';
import { emitDomainEvent } from '@thp/shared/observability/events';
import { logger } from '@thp/shared/observability/logger';
import {
  generator as configuredGenerator,
  type GenerationResult,
  type Generator,
  type TranscriptLine,
} from './generate';
import { resolveChapteredMindMap, resolveProposedMindMap } from './mind-map-draft';
import {
  indexTranscript,
  readProposedCitations,
  resolveChapteredCitations,
  resolveProposedCitations,
} from './scripture-draft';
import type { JobHandler } from './handlers';
import { withSpend } from './paid-failure';

/**
 * **The `generate_draft` step, doing the work the stub stood in for** — and it is the last stub in
 * this epic.
 *
 * Transcription completing chains into this step (the chain rule is untouched; what changed is the
 * handler behind it), and one provider call produces the summary and the description
 * ([3.6.1](docs/project/prd.md), [4.17.1](docs/project/prd.md)); the scripture and the mind map
 * are asked for chapter by chapter where the teaching has chapters
 * ([3.7.11](docs/project/prd.md), [3.8.1](docs/project/prd.md)). Four properties are worth naming
 * before the code:
 *
 * 1. **Nothing it writes is member-visible.** Two `review_item` rows, and that is all: no `summary`
 *    row is created, `recording.description` is untouched and `published_at` stays null
 *    ([3.21.2.2](docs/project/prd.md), [3.6.2](docs/project/prd.md)). Making something visible is
 *    an admin pressing a button, twice, in Ticket 02 and Ticket 04.
 * 2. **Running it twice leaves one draft per kind.** Dispatch is at-least-once, so the write
 *    replaces *open* drafts for the kinds it generated rather than appending. Closed items are
 *    never touched, which is what keeps the audit trail intact.
 * 3. **The transcript is joined from the segments.** There is no concatenated copy to read, because
 *    Story 2 Ticket 03 deliberately did not write one — the segments are the text.
 * 4. **A recording with no transcript fails the job**, naming that. Generating from nothing would
 *    produce a confident draft of an empty teaching, which is worse than a red row.
 */

/**
 * What a steered regeneration puts in `job.payload` (Story 3 Ticket 03).
 *
 * `null` on every chained job, which is what makes a payload-free run generate both kinds — so the
 * chain from `transcribe` never has to know this shape exists.
 */
export interface GenerateDraftPayload {
  /** Which artefacts to produce. Absent means all of them. */
  readonly kinds?: readonly ReviewKind[];
  /** The admin's sentence about what was wrong with the last draft. */
  readonly prompt?: string;
}

export interface GenerateDraftDependencies {
  readonly generator?: Generator;
  /** Where verse text comes from. Defaults to the one this process is configured with. */
  readonly bibleSource?: BibleSource;
  /** Where the drafts are written. Defaults to the process's pool. */
  readonly executor?: Executor;
}

/**
 * **The artefacts that are read chapter by chapter** when a teaching has chapters: the scripture
 * ([3.7.11](docs/project/prd.md)) and the mind map ([3.8.1](docs/project/prd.md)).
 *
 * Both for the same reason — each is a list of things *said at a place*, and a model handed one
 * chapter can neither place a passage or a theme in the wrong chapter nor lose the quiet ones in
 * the middle of ninety minutes. The summary and the description are about the teaching as a whole
 * and stay in the one call over all of it.
 */
export const CHAPTERED_KINDS: readonly ReviewKind[] = ['scripture', 'mind_map'];

/**
 * Read a job's payload without trusting it.
 *
 * The column is `jsonb` and the row was written by a route this process does not share memory
 * with, so every field is checked. An unreadable payload is read as **no payload** rather than as a
 * failure: the honest fallback for "I could not tell which kinds were asked for" is to generate
 * all of them, which is what a chained job asks for anyway.
 *
 * Exported so the parsing is unit-testable without a database in the way.
 */
export function readPayload(value: unknown): { kinds: ReviewKind[]; prompt: string | null } {
  const all = [...REVIEW_KINDS];
  if (typeof value !== 'object' || value === null) return { kinds: all, prompt: null };

  const { kinds, prompt } = value as GenerateDraftPayload;
  const wanted = Array.isArray(kinds) ? kinds.filter(isReviewKind) : [];
  const steering =
    typeof prompt === 'string' && prompt.trim() !== ''
      ? prompt.trim().slice(0, MAX_STEERING_PROMPT_LENGTH)
      : null;

  return { kinds: wanted.length > 0 ? wanted : all, prompt: steering };
}

/**
 * Build the handler.
 *
 * A factory rather than a function, so a test supplies a fake generator the same way the loop is
 * given a handler registry — and so nothing reads the environment until a job actually arrives.
 */
export function createGenerateDraftHandler(deps: GenerateDraftDependencies = {}): JobHandler {
  return async function generateDraft(job: JobRow): Promise<ProviderMeta> {
    const model = deps.generator ?? configuredGenerator();
    const { kinds, prompt } = readPayload(job.payload);
    const fields = { jobId: job.id, recordingId: job.recordingId, kinds, steered: prompt !== null };

    logger.info('generate_draft.started', fields);

    const recording = await findRecordingById(job.recordingId, deps.executor);
    if (!recording) throw fail(fields, `no recording ${job.recordingId}`);

    const transcript = await findTranscriptByRecording(job.recordingId, deps.executor);
    if (!transcript) {
      // Asked before the provider is, so a recording with nothing to summarise fails naming that
      // rather than spending a call on an empty prompt.
      throw fail(fields, `recording ${job.recordingId} has no transcript to generate from`);
    }

    const segments = await listSegments(transcript.id, deps.executor);
    if (segments.length === 0) {
      throw fail(fields, `the transcript for recording ${job.recordingId} has no segments in it`);
    }

    /*
     * Playback order, which is the order `listSegments` already decided — and **with the offsets
     * still on**, so a citation can come back saying where in the teaching it was read out
     * ([3.7.10](docs/project/prd.md)). Joining them into one string is the prompt module's job;
     * doing it here would throw away the numbers before the prompt could show them.
     */
    const lines: TranscriptLine[] = segments.map((one) => ({ startMs: one.startMs, text: one.text }));

    /*
     * **The chapters, which the scripture and the map are read by** ([3.7.11](docs/project/prd.md),
     * [3.8.1](docs/project/prd.md)). The chain cuts them before this step runs, so on a chained
     * run the list is in hand; on a steered regeneration it is whatever list the teaching has,
     * edited or not. A teaching with none — too short to divide ([3.22.4](docs/project/prd.md)) —
     * is read in one piece, citations and map included.
     */
    const chapters = await listChapters(job.recordingId, deps.executor);
    const chapterKinds =
      chapters.length > 0 ? kinds.filter((kind) => CHAPTERED_KINDS.includes(kind)) : [];
    const mapByChapter = chapterKinds.includes('mind_map');

    /*
     * **One call over the whole transcript for what is about the whole teaching, and one call per
     * chapter for what is said at a place in it.**
     *
     * The summary and the description are one call over everything — the one-call decision the
     * architecture took, for cost and for two answers that agree. The citations and the map are
     * asked for chapter by chapter, and in the *same* call per chapter: each chapter's lines are
     * sent once and both answers are read off them, so across the chapter calls the transcript is
     * sent once in total, whichever of the two were asked for.
     *
     * So a chained run on a teaching of seven chapters is eight calls, and the input it pays for
     * is the transcript twice plus the instructions once per call. A scripture-only regeneration
     * is the seven chapter calls and no whole one.
     */
    const wholeKinds = kinds.filter((kind) => !chapterKinds.includes(kind));
    let whole: GenerationResult | null = null;
    const perChapter: {
      chapter: ChapterRow;
      lines: readonly TranscriptLine[];
      result: GenerationResult;
    }[] = [];
    try {
      if (wholeKinds.length > 0) {
        whole = await model.generate({
          title: recording.title,
          lines,
          kinds: wholeKinds,
          steeringPrompt: prompt,
        });
      }
      if (chapterKinds.length > 0) {
        for (const [index, chapter] of chapters.entries()) {
          const own = chapterLines(lines, chapter, chapters[index + 1] ?? null);
          const result = await model.generate({
            title: recording.title,
            lines: own,
            kinds: chapterKinds,
            steeringPrompt: prompt,
            chapter: { title: chapter.title, summary: chapter.summary },
          });
          perChapter.push({ chapter, lines: own, result });
        }
      }
    } catch (cause) {
      // A chapter call that failed after earlier calls were billed is a paid failure for the
      // calls that were (paid-failure.ts); a first call that was refused spent nothing.
      const billed = spendOf(model.name, [
        ...(whole === null ? [] : [whole]),
        ...perChapter.map((one) => one.result),
      ]);
      const failure = fail(fields, cause instanceof Error ? cause.message : String(cause), cause);
      throw billed === null ? failure : withSpend(failure, billed);
    }

    /*
     * What the run cost, which is every call added up; which model and prompt produced it, which
     * is the same for every call; and the provider's id for the request, which is the first call's
     * — there is one column for it and one id is enough to find the rest beside it in the log.
     */
    const calls = [...(whole === null ? [] : [whole]), ...perChapter.map((one) => one.result)];
    const first = calls[0];
    if (first === undefined) throw fail(fields, 'nothing was asked for');
    const spend = {
      model: first.spend.model,
      modelVersion: first.spend.modelVersion,
      requestId: first.spend.requestId,
      inputTokens: calls.reduce((total, one) => total + one.spend.inputTokens, 0),
      outputTokens: calls.reduce((total, one) => total + one.spend.outputTokens, 0),
      costUsd: calls.reduce((total, one) => total + one.spend.costUsd, 0),
    };
    const promptVersion = first.promptVersion;
    // **From here on the calls have been paid for.** A refusal of the answer's shape or a write
    // that fails carries this, so the failed row counts in the day's ledger.
    const billed = spendOf(model.name, calls) as ProviderMeta;

    const provenance = (kind: ReviewKind): ReviewProvenance => ({
      model: spend.model,
      modelVersion: spend.modelVersion,
      promptVersion,
      steeringPrompt: prompt,
      // Everything this epic writes is AI-suggested and unedited at birth; the approve path is
      // what sets `editedByAdmin`. Built per field so a later kind with two fields is one loop.
      fields: { [REVIEW_FIELD[kind].name]: aiSuggested() },
    });

    // What a list-shaped kind proposed, resolved against the canon before anything is written.
    // Summed across the kinds rather than kept per kind, because there is one such kind and the
    // number is read as "how much of this run's answer was not usable".
    let dropped = 0;
    let duplicates = 0;
    // And what was a real citation the transcript did not bear out — no line to anchor it to, or
    // evidence the speaker never said there. The number that says the model is proposing passages
    // it associates with the topic rather than ones it heard.
    let unsupported = 0;
    // What the model was shown on the whole-transcript call, indexed so every proposal's anchor
    // and evidence are checked against the same lines the offsets came from. A chapter call's
    // proposals are checked against that chapter's lines instead (resolveChapteredCitations).
    const transcriptIndex = indexTranscript(lines);
    // The same count for the tree: themes past the eighth, concepts past the sixth, anything under
    // a concept, and nodes with no words on them ([3.8.1](docs/project/prd.md)).
    let nodesDropped = 0;

    /** The tree the model answered with, or a failure naming the shape it answered in instead. */
    const treeOf = (value: unknown, name: string): object => {
      // The same refusal as the list below: a tree that is not an object with themes in it is
      // prose by another name, and nothing is written.
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw fail(fields, `the ${name} came back as ${typeof value} rather than as a tree of themes`);
      }
      return value;
    };

    const draftOf = (kind: ReviewKind): string | readonly DraftedCitation[] | MindMapNode => {
      const field = REVIEW_FIELD[kind];

      if (field.shape === 'tree') {
        const resolved = mapByChapter
          ? resolveChapteredMindMap(
              recording.title,
              perChapter.map(({ chapter, result }) => ({
                label: chapter.title,
                anchorMs: chapter.startMs,
                proposed: treeOf(result.drafts[kind], field.name),
              })),
            )
          : resolveProposedMindMap(recording.title, treeOf(whole?.drafts[kind], field.name));
        nodesDropped += resolved.dropped;
        return resolved.root;
      }

      const value = whole?.drafts[kind];

      if (field.shape === 'text') return typeof value === 'string' ? value : '';

      // **The structure was required, so prose is a failure** (scope prd 3.1.2).
      // Thrown before anything is written, so a run that answered in the wrong shape leaves no
      // partial draft behind it. The adapter refuses this too; this is the handler refusing to
      // trust that it did.
      const listOf = (answer: unknown): readonly unknown[] => {
        if (!Array.isArray(answer)) {
          throw fail(
            fields,
            `the ${field.name} came back as ${typeof answer} rather than as a list of citations`,
          );
        }
        return answer;
      };

      /*
       * **Chapter by chapter, where the teaching was asked about that way**
       * ([3.7.11](docs/project/prd.md)): each chapter's proposals are checked against that
       * chapter's lines and de-duplicated within it, so a passage the speaker returns to in a
       * later chapter is kept there too, with its own anchor.
       */
      const resolved = chapterKinds.includes(kind)
        ? resolveChapteredCitations(
            perChapter.map(({ lines: own, result }) => ({
              proposed: readProposedCitations(listOf(result.drafts[kind])),
              lines: own,
            })),
          )
        : resolveProposedCitations(readProposedCitations(listOf(value)), transcriptIndex);
      dropped += resolved.dropped;
      unsupported += resolved.unsupported;
      duplicates += resolved.duplicates;
      return resolved.citations;
    };

    let items: NewReviewItem[];
    let verses: Awaited<ReturnType<typeof resolveVerses>>;
    try {
      items = kinds.map((kind) => ({
        kind,
        fields: { [REVIEW_FIELD[kind].name]: draftOf(kind) },
        provenance: provenance(kind),
      }));

      // **The verses of what was just drafted, before the item is written**
      // (scope plan 3.2.3). Before rather than after, so an admin
      // opening the item the moment it appears reads the passages rather than watching them arrive.
      verses = await resolveVerses(citationsIn(items), deps, fields);

      await replaceOpenDrafts(job.recordingId, items, deps.executor);
    } catch (cause) {
      throw withSpend(cause, billed);
    }

    const providerMeta: ProviderMeta = {
      provider: model.name,
      model: spend.model,
      modelVersion: spend.modelVersion,
      promptVersion,
      inputTokens: spend.inputTokens,
      outputTokens: spend.outputTokens,
      costUsd: spend.costUsd,
      requestId: spend.requestId,
      // How many calls the run took: one over the whole transcript when the summary or the
      // description was asked for, plus one per chapter when the scripture or the map was.
      generationCalls: calls.length,
      // scope prd 3.1.3: what the machine proposed and could not be stored is a
      // number on the run that proposed it, so a prompt going wrong is visible rather than quiet.
      citationsDropped: dropped,
      citationsUnsupported: unsupported,
      citationsDuplicated: duplicates,
      // The tree's own number, read the same way: how much of the map the model proposed did not
      // fit the three levels and the caps a map has ([3.8.1](docs/project/prd.md)).
      mindMapNodesDropped: nodesDropped,
      // scope prd 3.3.9: what the lookups cost, on the job that caused them. A
      // free source spends nothing and says so; what is worth reading is the second number — the
      // calls the cache meant nobody had to make.
      versesFetched: verses.fetched,
      versesHeld: verses.held,
      verseSourceRequestId: verses.requestId,
    };

    logger.info('generate_draft.succeeded', {
      ...fields,
      provider: model.name,
      items: items.length,
      ...providerMeta,
    });

    if (dropped > 0 || unsupported > 0 || duplicates > 0) {
      // Its own line, at warn, because it is the one thing about a *successful* run that somebody
      // should look at: the step worked and part of what the model said was not usable.
      logger.warn('generate_draft.citations_discarded', {
        ...fields,
        dropped,
        unsupported,
        duplicates,
      });
    }
    if (nodesDropped > 0) {
      logger.warn('generate_draft.mind_map_nodes_discarded', { ...fields, dropped: nodesDropped });
    }

    // No notice to the admins' inboxes: the operator took pipeline updates out of the bell, so a
    // draft waiting on a person is read in the review queue and the pipeline view, nowhere else.
    emitDomainEvent({ type: 'draft_generated', recordingId: job.recordingId, kinds });

    return providerMeta;
  };
}

/**
 * **One chapter's stretch of the transcript**: every line from the chapter's start up to the next
 * chapter's start, or to the end for the last one. Boundaries fall on segment starts
 * ([3.22.5](docs/project/prd.md)), so the first line of a chapter is the line its boundary names.
 */
export function chapterLines(
  lines: readonly TranscriptLine[],
  chapter: Pick<ChapterRow, 'startMs'>,
  next: Pick<ChapterRow, 'startMs'> | null,
): TranscriptLine[] {
  return lines.filter(
    (line) => line.startMs >= chapter.startMs && (next === null || line.startMs < next.startMs),
  );
}

/** What a freshly generated field's provenance says. */
function aiSuggested(): FieldProvenance {
  return { aiSuggested: true, editedByAdmin: false };
}

/** Every citation across the items this run is about to write, whatever kind carried them. */
function citationsIn(items: readonly NewReviewItem[]): ScriptureCitation[] {
  const found: ScriptureCitation[] = [];
  for (const item of items) {
    // `fields` is `unknown` on the way into the `jsonb` column, so it is read as what this handler
    // just put there rather than trusted to be anything.
    for (const value of Object.values(item.fields as Record<string, unknown>)) {
      if (Array.isArray(value)) found.push(...(value as readonly ScriptureCitation[]));
    }
  }
  return found;
}

/**
 * **Resolve the passages, and never fail the step over them**
 * (scope plan 3.2.4).
 *
 * The deliberate exception to docs/project/prd.md 3.21.2.3's halt-on-failure rule, and the reason
 * it is deliberate is scope prd 3.3.5: the artefact this step produces is the
 * citation, and verse text is a convenience on top of it. A source that is down leaves the
 * references exactly where they are, marked as having no text yet by there being none — which is
 * the state the review form and the member surface already draw a quiet line for.
 *
 * The port promises not to throw over a source that refuses. This catches anyway, because the write
 * behind it can: a cache that will not accept a row is still not a reason to lose the draft.
 */
async function resolveVerses(
  citations: readonly ScriptureCitation[],
  deps: GenerateDraftDependencies,
  fields: Record<string, string | boolean | readonly ReviewKind[]>,
): Promise<{ fetched: number; held: number; requestId: string | null }> {
  if (citations.length === 0) return { fetched: 0, held: 0, requestId: null };

  try {
    const resolved = await resolvePassages(citations, {
      ...(deps.bibleSource === undefined ? {} : { source: deps.bibleSource }),
      ...(deps.executor === undefined ? {} : { executor: deps.executor }),
    });
    return { fetched: resolved.fetched, held: resolved.held, requestId: resolved.requestId };
  } catch (cause) {
    // At warn, not error: the step is succeeding, and what an operator wants to know is that the
    // teaching went through with its citations carrying no text.
    logger.warn('generate_draft.verses_unresolved', {
      ...fields,
      citations: citations.length,
      reason: cause instanceof Error ? cause.message : String(cause),
    });
    return { fetched: 0, held: 0, requestId: null };
  }
}

/**
 * What a run has paid so far, in the shape the succeeded row records it — or `null` before the
 * first call has answered, when nothing has been billed.
 */
function spendOf(provider: string, calls: readonly GenerationResult[]): ProviderMeta | null {
  const first = calls[0];
  if (first === undefined) return null;
  return {
    provider,
    model: first.spend.model,
    modelVersion: first.spend.modelVersion,
    promptVersion: first.promptVersion,
    inputTokens: calls.reduce((total, one) => total + one.spend.inputTokens, 0),
    outputTokens: calls.reduce((total, one) => total + one.spend.outputTokens, 0),
    costUsd: calls.reduce((total, one) => total + one.spend.costUsd, 0),
    requestId: first.spend.requestId,
    generationCalls: calls.length,
  };
}

/** Log the failure with the whole of it, and hand back the sentence the job row will carry. */
function fail(fields: Record<string, unknown>, reason: string, cause?: unknown): Error {
  logger.error('generate_draft.failed', {
    ...fields,
    reason,
    ...(cause instanceof Error ? { error: cause.stack ?? cause.message } : {}),
  });
  return new Error(reason);
}
