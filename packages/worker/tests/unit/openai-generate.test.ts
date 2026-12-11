import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REVIEW_KINDS } from '@thp/shared';
import { GenerationError, type GenerationRequest } from '../../src/generate';
import {
  OPENAI_GENERATE_ENDPOINT,
  OPENAI_GENERATE_MODEL,
  buildChapterRequestBody,
  buildReflectionRequestBody,
  buildRequestBody,
  costOf,
  mapChapterResponse,
  mapReflectionResponse,
  mapResponse,
  openAiGenerator,
  toStrictSchema,
  type HttpTransport,
} from '../../src/generate/openai';
import {
  CHAPTER_TOOL_NAME,
  DRAFT_TOOL_NAME,
  REFLECTION_TOOL_NAME,
} from '../../src/generate/prompt';
import { readProposedCitations } from '../../src/scripture-draft';

/**
 * The second generation adapter, against responses in the provider's shape and a transport that
 * reaches no network.
 *
 * What is under test is what differs from the first adapter, because everything after the tool's
 * arguments are in hand is shared (`answer.ts`) and tested there through the first:
 *
 * 1. **The request**: the same prompt and fields, one forced function, and a *strict* schema —
 *    which has no optional properties, so the optional ones must become nullable rather than be
 *    forced on the model.
 * 2. **The mapping**: arguments arrive as a string of JSON inside a list of output items, a
 *    response can be cut off `incomplete`, and cached input is billed at its own rate.
 * 3. **The prose answer fails**, as it does behind the first adapter.
 */

function fixture(name: string): string {
  return readFileSync(resolve(import.meta.dirname, '..', 'fixtures', name), 'utf8');
}

const FUNCTION_CALL = fixture('openai-function-call.json');
const PROSE = fixture('openai-prose.json');

const LINES = Array.from({ length: 200 }, (_unused, index) => ({
  startMs: index * 10_000,
  text: `Sentence number ${index} of the teaching.`,
}));

const REQUEST: GenerationRequest = {
  title: 'The kindness of God',
  lines: LINES,
  kinds: [...REVIEW_KINDS],
  steeringPrompt: null,
};

function transportOf(body: string, status = 200): {
  transport: HttpTransport;
  calls: { url: string; body: string; headers: Record<string, string> }[];
} {
  const calls: { url: string; body: string; headers: Record<string, string> }[] = [];
  const transport: HttpTransport = async (url, init) => {
    calls.push({ url, body: init.body, headers: init.headers });
    return { ok: status >= 200 && status < 300, status, text: async () => body };
  };
  return { transport, calls };
}

/** A response carrying one function call with these arguments. */
function called(toolName: string, args: unknown, usage: Record<string, unknown> = {}): string {
  return JSON.stringify({
    id: 'resp_made-up',
    status: 'completed',
    model: OPENAI_GENERATE_MODEL,
    output: [{ type: 'function_call', name: toolName, arguments: typeof args === 'string' ? args : JSON.stringify(args) }],
    usage: { input_tokens: 10, output_tokens: 2, ...usage },
  });
}

interface Schema {
  type?: unknown;
  description?: string;
  properties?: Record<string, Schema>;
  required?: string[];
  additionalProperties?: boolean;
  items?: Schema;
}

interface Body {
  model: string;
  instructions: string;
  input: string;
  tools: { type: string; name: string; strict: boolean; parameters: Schema }[];
  tool_choice: { type: string; name: string };
  parallel_tool_calls: boolean;
  store: boolean;
  max_output_tokens: number;
}

describe('the request the adapter builds', () => {
  it('is one call carrying the whole transcript', () => {
    const body = buildRequestBody(REQUEST) as unknown as Body;

    expect(body.input).toContain('Sentence number 0 of the teaching.');
    expect(body.input).toContain('Sentence number 199 of the teaching.');
    expect(body.input).toContain(REQUEST.title);
    expect(body.instructions).toContain(DRAFT_TOOL_NAME);
    expect(body.model).toBe(OPENAI_GENERATE_MODEL);
  });

  it('forces one strict function rather than hoping for it', () => {
    const body = buildRequestBody(REQUEST) as unknown as Body;

    expect(body.tool_choice).toEqual({ type: 'function', name: DRAFT_TOOL_NAME });
    expect(body.parallel_tool_calls).toBe(false);
    expect(body.tools).toHaveLength(1);
    expect(body.tools[0]?.name).toBe(DRAFT_TOOL_NAME);
    expect(body.tools[0]?.strict).toBe(true);
    expect(Object.keys(body.tools[0]?.parameters.properties ?? {}).sort()).toEqual([
      'citations',
      'description',
      'mindMap',
      'summary',
    ]);
  });

  it('does not leave the transcript stored at the provider', () => {
    // The provider keeps responses for later retrieval unless told otherwise, and nothing here
    // retrieves one.
    expect((buildRequestBody(REQUEST) as unknown as Body).store).toBe(false);
    expect((buildChapterRequestBody({ title: 'T', lines: LINES, durationMs: 2_000_000 }) as unknown as Body).store).toBe(false);
  });

  it('asks only for the fields the kinds name, so a regeneration pays for one', () => {
    const body = buildRequestBody({ ...REQUEST, kinds: ['summary'] }) as unknown as Body;
    expect(Object.keys(body.tools[0]?.parameters.properties ?? {})).toEqual(['summary']);
  });

  it('asks for chapters and for questions with their own tools', () => {
    const chapters = buildChapterRequestBody({ title: 'T', lines: LINES, durationMs: 2_000_000 }) as unknown as Body;
    expect(chapters.tool_choice.name).toBe(CHAPTER_TOOL_NAME);
    expect(chapters.input).toContain('Sentence number 199 of the teaching.');

    const reflections = buildReflectionRequestBody({
      title: 'T',
      subjects: [{ key: 'a', title: 'A part', summary: 'What it says.' }],
    }) as unknown as Body;
    expect(reflections.tool_choice.name).toBe(REFLECTION_TOOL_NAME);
    expect(reflections.input).toContain('What it says.');
  });
});

/**
 * **The reason this adapter restates the schema itself.** Left alone, the endpoint makes every
 * property of a strict function required and not nullable — which forces a verse onto a
 * whole-chapter citation and a guessed offset onto every map node, the two things the instructions
 * tell the model never to do.
 */
describe('a strict schema, with what was optional made nullable', () => {
  it('requires every property and admits no others, at every level', () => {
    const body = buildRequestBody(REQUEST) as unknown as Body;
    const root = body.tools[0]?.parameters;
    const citation = root?.properties?.['citations']?.items;
    const theme = root?.properties?.['mindMap']?.properties?.['themes']?.items;
    const point = theme?.properties?.['points']?.items;

    for (const node of [root, citation, root?.properties?.['mindMap'], theme, point]) {
      expect(node?.additionalProperties).toBe(false);
      expect([...(node?.required ?? [])].sort()).toEqual(Object.keys(node?.properties ?? {}).sort());
    }
  });

  it('lets the verses of a whole chapter, and an offset that cannot be placed, be null', () => {
    const body = buildRequestBody(REQUEST) as unknown as Body;
    const root = body.tools[0]?.parameters;
    const citation = root?.properties?.['citations']?.items?.properties ?? {};
    const theme = root?.properties?.['mindMap']?.properties?.['themes']?.items?.properties ?? {};

    expect(citation['verseStart']?.type).toEqual(['integer', 'null']);
    expect(citation['verseEnd']?.type).toEqual(['integer', 'null']);
    expect(citation['verseStart']?.description).toMatch(/null/);
    expect(theme['anchorMs']?.type).toEqual(['integer', 'null']);
    expect(theme['points']?.items?.properties?.['anchorMs']?.type).toEqual(['integer', 'null']);
  });

  it('leaves what was already required exactly as it was asked for', () => {
    const body = buildRequestBody(REQUEST) as unknown as Body;
    const citation = body.tools[0]?.parameters.properties?.['citations']?.items?.properties ?? {};

    // The anchor and the evidence are the proof a citation comes with; neither may be null.
    expect(citation['anchorMs']?.type).toBe('integer');
    expect(citation['evidence']?.type).toBe('string');
    expect(citation['book']?.type).toBe('string');
  });

  it('passes through anything that is not an object schema', () => {
    expect(toStrictSchema('text')).toBe('text');
    expect(toStrictSchema(null)).toBeNull();
    expect(toStrictSchema({ type: 'string', description: 'A word.' })).toEqual({
      type: 'string',
      description: 'A word.',
    });
  });
});

describe('the response the adapter maps', () => {
  it('turns a function call into one value per kind, and the spend beside it', () => {
    const result = mapResponse(FUNCTION_CALL, [...REVIEW_KINDS]);

    expect(result.drafts.summary).toContain('second chapter');
    expect(result.drafts.recording_metadata).toContain('close reading');
    expect(result.spend.model).toBe('gpt-6.2-sol');
    expect(result.spend.inputTokens).toBe(81_234);
    expect(result.spend.outputTokens).toBe(512);
    expect(result.spend.requestId).toBe('resp_a-known-request-id');
    expect(result.promptVersion).not.toBe('');
  });

  it('hands on a null verse as no verse, which is what a whole chapter is', () => {
    const result = mapResponse(FUNCTION_CALL, ['scripture']);
    const proposed = readProposedCitations(result.drafts.scripture);

    expect(proposed[1]).toMatchObject({ book: 'Psalm', chapter: 23, verseStart: null, verseEnd: null });
    expect(proposed[0]).toMatchObject({ book: 'Romans', chapter: 8, verseStart: 1, verseEnd: 4, anchorMs: 4000 });
  });

  it('fails a prose answer, naming the tool that was not called', () => {
    expect(() => mapResponse(PROSE, [...REVIEW_KINDS])).toThrowError(GenerationError);
    expect(() => mapResponse(PROSE, [...REVIEW_KINDS])).toThrowError(
      new RegExp(`without calling ${DRAFT_TOOL_NAME}`),
    );
  });

  it('fails an answer the output ceiling cut off, saying that rather than "bad JSON"', () => {
    const cut = JSON.stringify({
      id: 'resp_cut',
      status: 'incomplete',
      incomplete_details: { reason: 'max_output_tokens' },
      model: OPENAI_GENERATE_MODEL,
      output: [{ type: 'function_call', name: DRAFT_TOOL_NAME, arguments: '{"summary":"It began and th' }],
      usage: { input_tokens: 10, output_tokens: 16_000 },
    });

    expect(() => mapResponse(cut, ['summary'])).toThrowError(/stopped before it had finished.*max_output_tokens/);
  });

  it('fails arguments that are not JSON, naming the tool', () => {
    expect(() => mapResponse(called(DRAFT_TOOL_NAME, '{"summary":'), ['summary'])).toThrowError(
      new RegExp(`called ${DRAFT_TOOL_NAME} with arguments that are not JSON`),
    );
  });

  it('holds the fields to the same shapes the first adapter does', () => {
    expect(() => mapResponse(called(DRAFT_TOOL_NAME, { summary: 'Only one.' }), [...REVIEW_KINDS])).toThrowError(
      /without a description/,
    );
    expect(() => mapResponse(called(DRAFT_TOOL_NAME, { citations: ['Romans 8:1-4'] }), ['scripture'])).toThrowError(
      /other than a list of entries/,
    );
    // An empty list is an answer: a teaching the machine finds no scripture in still has a draft.
    expect(mapResponse(called(DRAFT_TOOL_NAME, { citations: [] }), ['scripture']).drafts.scripture).toEqual([]);
  });

  it('fails a body that is not JSON at all', () => {
    expect(() => mapResponse('<html>gateway timeout</html>', ['summary'])).toThrowError(/not JSON/);
  });

  it('maps a chapter list and a set of questions through their own tools', () => {
    const chapters = mapChapterResponse(
      called(CHAPTER_TOOL_NAME, { chapters: [{ startMs: 0, title: ' Opening ', summary: 'How it begins.' }] }),
    );
    expect(chapters.chapters).toEqual([{ startMs: 0, title: 'Opening', summary: 'How it begins.' }]);
    expect(() => mapChapterResponse(called(DRAFT_TOOL_NAME, { chapters: [] }))).toThrowError(
      new RegExp(`without calling ${CHAPTER_TOOL_NAME}`),
    );

    const reflections = mapReflectionResponse(
      called(REFLECTION_TOOL_NAME, { reflections: [{ key: 'a', question: 'How has this week gone?' }, { key: 'b', question: '  ' }] }),
    );
    expect(reflections.reflections).toEqual([{ key: 'a', question: 'How has this week gone?' }]);
  });
});

describe('what a call cost', () => {
  it('prices input and output at their own rates', () => {
    // $2/M in and $10/M out: an ~80k-token transcript and ~1k of output.
    expect(costOf(81_234, 1_000)).toBeCloseTo(0.172_468, 6);
    expect(costOf(0, 0)).toBe(0);
    expect(mapResponse(FUNCTION_CALL, [...REVIEW_KINDS]).spend.costUsd).toBeCloseTo(0.167_588, 6);
  });

  it('prices the part of the input the provider served from its cache as cached', () => {
    // A step re-run inside the cache window: the tokens are reported inside the input count, and
    // billed at a twentieth. Counting them at full price overstates the day; not counting them
    // understates it.
    const rerun = called(DRAFT_TOOL_NAME, { summary: 'Again.' }, {
      input_tokens: 10_000,
      input_tokens_details: { cached_tokens: 9_000 },
      output_tokens: 100,
    });
    const spend = mapResponse(rerun, ['summary']).spend;

    expect(spend.inputTokens).toBe(10_000);
    expect(spend.costUsd).toBeCloseTo(0.002 + 0.0009 + 0.001, 6);
  });
});

describe('the adapter end to end, without a network', () => {
  it('posts once, to the one endpoint, with the key as a bearer token', async () => {
    const { transport, calls } = transportOf(FUNCTION_CALL);
    const model = openAiGenerator({ apiKey: 'a-key', transport });

    const result = await model.generate(REQUEST);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(OPENAI_GENERATE_ENDPOINT);
    expect(calls[0]?.headers['authorization']).toBe('Bearer a-key');
    expect(calls[0]?.body).toContain('Sentence number 199 of the teaching.');
    expect(result.drafts.summary).toContain('second chapter');
    expect(model.name).toBe('openai');
  });

  it('fails with the provider’s own words when it refuses', async () => {
    const { transport } = transportOf('rate limit exceeded', 429);
    const model = openAiGenerator({ apiKey: 'a-key', transport });

    await expect(model.generate(REQUEST)).rejects.toThrowError(/HTTP 429: rate limit exceeded/);
  });

  it('fails naming the timeout rather than hanging the worker forever', async () => {
    const model = openAiGenerator({
      apiKey: 'a-key',
      timeoutMs: 5,
      transport: (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    });

    await expect(model.generate(REQUEST)).rejects.toThrowError(/did not answer within/);
  });
});
