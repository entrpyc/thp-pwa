import { REVIEW_FIELD, type ProposedCitation, type ProposedMindMap, type ReviewKind } from '@thp/shared';
import {
  GenerationError,
  type GeneratedDraft,
  type GeneratedDrafts,
  type ProposedChapter,
  type ProposedReflection,
} from './generator';
import { DRAFT_TOOL_NAME } from './prompt';

/**
 * **What a forced tool call carried, read into the port's answer — the same way whoever answered.**
 *
 * Every adapter asks for the same three tools with the same three schemas, and every provider hands
 * the arguments back as one object. Finding that object in a response is vendor-shaped and stays in
 * the adapter; deciding whether the object *is* a draft, a chapter list or a set of questions is
 * not, and it lives here so two adapters cannot come to hold a model to two different standards.
 *
 * **This file names no provider**, for the reason the prompt module does not: it is about the
 * artefacts, not about who wrote them.
 */

/** A response body, parsed — or the one failure every adapter phrases the same way. */
export function parseProviderJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch (cause) {
    throw new GenerationError('The generation provider answered with something that is not JSON', {
      cause,
    });
  }
}

/**
 * The arguments of the tool call, or the failure that names the tool that was not called.
 *
 * **A prose answer fails.** A model that ignored the forced tool and wrote a paragraph produced no
 * arguments, and the honest thing to do with that is fail the job naming what happened rather than
 * salvage structure out of free text. `nothing` finishes the sentence — what there is none of.
 */
export function requireToolArguments(
  input: unknown,
  toolName: string,
  nothing: string,
): Record<string, unknown> {
  if (typeof input !== 'object' || input === null) {
    throw new GenerationError(
      `The generation provider answered without calling ${toolName}, so ${nothing} to record. ` +
        'Run this step again.',
    );
  }
  return input as Record<string, unknown>;
}

/**
 * A draft tool call's arguments, turned into one value per kind asked for.
 *
 * **A list is required to be a list**, a tree a tree and a paragraph a paragraph: a model that
 * answered a field in another shape has not answered in the structure that was required, and the
 * job fails rather than storing prose as though it were citations (scope prd 3.1.2). An *empty*
 * list is a real answer and passes.
 */
export function readDraftArguments(
  input: Record<string, unknown>,
  kinds: readonly ReviewKind[],
): GeneratedDrafts {
  const drafts: Record<string, GeneratedDraft> = {};
  for (const kind of kinds) {
    const field = REVIEW_FIELD[kind];
    const value = input[field.name];

    if (field.shape === 'list') {
      if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'object' || entry === null)) {
        throw new GenerationError(
          `The generation provider answered the ${field.name} as something other than a list of ` +
            'entries, so there is nothing structured to record. Run this step again.',
        );
      }
      drafts[kind] = value as readonly ProposedCitation[];
      continue;
    }

    if (field.shape === 'tree') {
      // **A tree is required to be an object with themes in it.** Prose, a bare list or nothing at
      // all is the same failure a prose citation list is: no structure to record, run it again.
      if (
        typeof value !== 'object' ||
        value === null ||
        Array.isArray(value) ||
        !Array.isArray((value as ProposedMindMap).themes)
      ) {
        throw new GenerationError(
          `The generation provider answered the ${field.name} as something other than a tree of ` +
            'themes, so there is nothing structured to record. Run this step again.',
        );
      }
      drafts[kind] = value as ProposedMindMap;
      continue;
    }

    if (typeof value !== 'string' || value.trim() === '') {
      throw new GenerationError(
        `The generation provider called ${DRAFT_TOOL_NAME} without a ${field.name} in it.`,
      );
    }
    drafts[kind] = value.trim();
  }
  return drafts as GeneratedDrafts;
}

/**
 * A chapter tool call's arguments, turned into the proposals.
 *
 * **An empty list passes.** It is what a teaching too short to divide comes back as
 * ([3.22.4](docs/project/prd.md)).
 *
 * **Nothing here checks the boundaries.** Whether they ascend, whether they land on a transcript
 * line and whether there are enough of them are the handler's questions.
 */
export function readChapterArguments(input: Record<string, unknown>): ProposedChapter[] {
  const proposed = input['chapters'];
  if (!Array.isArray(proposed)) {
    throw new GenerationError(
      'The generation provider answered the chapters as something other than a list, so there is ' +
        'nothing structured to record. Run this step again.',
    );
  }

  const chapters: ProposedChapter[] = [];
  for (const entry of proposed) {
    if (typeof entry !== 'object' || entry === null) {
      throw new GenerationError(
        'The generation provider answered with a chapter that is not an object. Run this step again.',
      );
    }
    const { startMs, title, summary } = entry as Record<string, unknown>;
    if (typeof startMs !== 'number' || typeof title !== 'string' || typeof summary !== 'string') {
      throw new GenerationError(
        'The generation provider answered with a chapter missing its start, title or summary. ' +
          'Run this step again.',
      );
    }
    // Trimmed here and refused nowhere: a title with a stray newline on it is the model being
    // untidy, not the model failing to answer in the structure that was required.
    chapters.push({ startMs, title: title.trim(), summary: summary.trim() });
  }
  return chapters;
}

/**
 * A reflection tool call's arguments, turned into the questions.
 *
 * **A question under a key nobody asked for is kept** — the handler matches keys and ignores the
 * rest — and a blank question is dropped here rather than written, because a question with no
 * words is not a question a member can be asked.
 */
export function readReflectionArguments(input: Record<string, unknown>): ProposedReflection[] {
  const proposed = input['reflections'];
  if (!Array.isArray(proposed)) {
    throw new GenerationError(
      'The generation provider answered the questions as something other than a list, so there ' +
        'is nothing structured to record. Run this step again.',
    );
  }

  const reflections: ProposedReflection[] = [];
  for (const entry of proposed) {
    if (typeof entry !== 'object' || entry === null) {
      throw new GenerationError(
        'The generation provider answered with a question that is not an object. Run this step again.',
      );
    }
    const { key, question } = entry as Record<string, unknown>;
    if (typeof key !== 'string' || typeof question !== 'string') {
      throw new GenerationError(
        'The generation provider answered with a question missing its key or its text. Run this ' +
          'step again.',
      );
    }
    const text = question.trim();
    if (text === '') continue;
    reflections.push({ key: key.trim(), question: text });
  }
  return reflections;
}
