import type { ReviewKind } from '@thp/shared';
import { redactProviderText } from '@thp/shared/observability/redact';
import {
  parseProviderJson,
  readChapterArguments,
  readDraftArguments,
  readReflectionArguments,
  requireToolArguments,
} from './answer';
import { readGenerateApiKey, type EnvSource } from './env';
import {
  GenerationError,
  type ChapterRequest,
  type ChapterResult,
  type GenerationRequest,
  type GenerationResult,
  type GenerationSpend,
  type Generator,
  type ReflectionRequest,
  type ReflectionResult,
} from './generator';
import {
  CHAPTER_PROMPT_VERSION,
  CHAPTER_SYSTEM_PROMPT,
  CHAPTER_TOOL_NAME,
  CHAPTER_TOOL_SCHEMA,
  DRAFT_TOOL_NAME,
  PROMPT_VERSION,
  REFLECTION_PROMPT_VERSION,
  REFLECTION_SYSTEM_PROMPT,
  REFLECTION_TOOL_NAME,
  REFLECTION_TOOL_SCHEMA,
  SYSTEM_PROMPT,
  buildChapterUserPrompt,
  buildReflectionUserPrompt,
  buildToolSchema,
  buildUserPrompt,
} from './prompt';

/**
 * **The second generation adapter** — the other file tools/generate-boundary.ts permits to name a
 * generation provider, chosen by `GENERATE_PROVIDER=openai`.
 *
 * It exists because a measurement on a real teaching said the model matters more than the prompt:
 * given the same chapter prompt, the first adapter's model proposed seventeen chapters of one to
 * three minutes where five to twelve were asked for, and given the same scripture prompt it found
 * none of the passages the speaker quoted, while this one kept to the range and found them. The
 * port is what made trying that one file.
 *
 * It speaks the provider's **Responses** endpoint over plain `fetch`, for the reason the first
 * adapter uses no SDK. Three things differ from that adapter, and each is the provider's shape
 * rather than a different idea of what a draft is:
 *
 * 1. **The tool is forced *and* strict.** This surface guarantees that a strict function's
 *    arguments match its schema, so a draft arrives as valid JSON with every field present. The
 *    price is that a strict schema has no optional properties — see {@link toStrictSchema}, which
 *    is why an entry with no verses carries `null` rather than leaving the key out.
 * 2. **The model reasons before it answers**, and those tokens are billed as output and count
 *    against the output ceiling. The ceilings below are sized for that.
 * 3. **`store: false`.** The provider keeps responses for retrieval by default; a transcript of a
 *    teaching is not something to leave on somebody else's shelf for a feature nothing here uses.
 *
 * What it shares is everything after the arguments are in hand: `answer.ts` holds both adapters to
 * one standard of what a draft, a chapter list and a set of questions are.
 */

/** Where the Responses endpoint lives. The only URL this adapter generates at. */
export const OPENAI_GENERATE_ENDPOINT = 'https://api.openai.com/v1/responses';

/** The model the measurement was made on, and the one the rates below are quoted for. */
export const OPENAI_GENERATE_MODEL = 'gpt-6.2-sol';

/** $2 per million input tokens the provider did not serve from its prompt cache. */
export const OPENAI_GENERATE_USD_PER_MILLION_INPUT = 2;

/** $0.10 per million input tokens it did. A re-run inside the cache window is mostly these. */
export const OPENAI_GENERATE_USD_PER_MILLION_CACHED_INPUT = 0.1;

/** $10 per million output tokens — the answer and the reasoning before it, billed alike. */
export const OPENAI_GENERATE_USD_PER_MILLION_OUTPUT = 10;

/**
 * Room for a summary, a description, the citations and a map — **and for the reasoning that comes
 * first**, which is billed as output and counts against this. A ceiling rather than a target: an
 * answer cut off by it comes back `incomplete` and fails the job, so it is sized to be out of the
 * way of an honest answer and in the way of a runaway one.
 */
export const OPENAI_MAX_OUTPUT_TOKENS = 16_000;

/** The same, for a chapter list or a set of questions — shorter answers, the same reasoning. */
export const OPENAI_MAX_LIST_OUTPUT_TOKENS = 8_000;

/** Ten minutes, for the reason the first adapter gives: a ceiling on a provider that never answers. */
export const OPENAI_GENERATE_TIMEOUT_MS = 10 * 60 * 1000;

/** The `fetch` the adapter calls. A parameter so a unit test can drive a refusal without a network. */
export type HttpTransport = (
  url: string,
  init: {
    readonly method: string;
    readonly headers: Record<string, string>;
    readonly body: string;
    readonly signal: AbortSignal;
  },
) => Promise<{
  readonly ok: boolean;
  readonly status: number;
  text(): Promise<string>;
}>;

export interface OpenAiGeneratorOptions {
  readonly apiKey?: string;
  readonly transport?: HttpTransport;
  readonly timeoutMs?: number;
  readonly env?: EnvSource;
}

export function openAiGenerator(options: OpenAiGeneratorOptions = {}): Generator {
  const { env = process.env, timeoutMs = OPENAI_GENERATE_TIMEOUT_MS } = options;
  const apiKey = options.apiKey ?? readGenerateApiKey(env, 'openai');
  const transport = options.transport ?? (globalThis.fetch as unknown as HttpTransport);

  /** The one call, shared by the three methods of the port — see the first adapter's `call`. */
  async function call(body: Record<string, unknown>): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await transport(OPENAI_GENERATE_ENDPOINT, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!response.ok) {
        const detail = redactProviderText(await response.text().catch(() => ''));
        throw new GenerationError(
          `The generation provider refused the request with HTTP ${response.status}${detail ? `: ${detail}` : ''}`,
        );
      }
      return await response.text();
    } catch (cause) {
      if (cause instanceof GenerationError) throw cause;
      if (controller.signal.aborted) {
        throw new GenerationError(
          `The generation provider did not answer within ${Math.round(timeoutMs / 60_000)} minutes`,
          { cause },
        );
      }
      throw new GenerationError(
        `The generation provider could not be reached: ${cause instanceof Error ? cause.message : String(cause)}`,
        { cause },
      );
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    name: 'openai',

    async generate(request: GenerationRequest): Promise<GenerationResult> {
      return mapResponse(await call(buildRequestBody(request)), request.kinds);
    },

    async segmentChapters(request: ChapterRequest): Promise<ChapterResult> {
      return mapChapterResponse(await call(buildChapterRequestBody(request)));
    },

    async writeReflections(request: ReflectionRequest): Promise<ReflectionResult> {
      return mapReflectionResponse(await call(buildReflectionRequestBody(request)));
    },
  };
}

/**
 * **A tool schema, restated the way a strict function requires it.**
 *
 * A strict function's schema must list every property as required and admit no others; that is
 * what the guarantee is bought with. The prompt module's schemas are written for any provider and
 * leave some properties optional — the verses of a whole-chapter citation, the offset of a map node
 * that cannot be placed — so each optional property becomes a required one that may be `null`, and
 * is told so. Left to itself the endpoint makes them required and *not* nullable, which forces a
 * verse onto a whole chapter and a guessed offset onto every node: exactly what the instructions
 * forbid.
 *
 * Downstream already reads `null` as absent — `readProposedCitations` and `checkAnchorMs` both do —
 * so nothing past this file knows the difference.
 *
 * Exported so the restating is testable without a transport in the way.
 */
export function toStrictSchema(schema: unknown): unknown {
  if (typeof schema !== 'object' || schema === null || Array.isArray(schema)) return schema;
  const node = schema as Record<string, unknown>;

  const strict: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === 'properties' || key === 'required') continue;
    strict[key] = key === 'items' ? toStrictSchema(value) : value;
  }

  const properties = node['properties'];
  if (typeof properties === 'object' && properties !== null) {
    const asked = new Set(Array.isArray(node['required']) ? (node['required'] as unknown[]) : []);
    const restated: Record<string, unknown> = {};
    for (const [name, child] of Object.entries(properties as Record<string, unknown>)) {
      const one = toStrictSchema(child);
      restated[name] = asked.has(name) ? one : nullable(one);
    }
    strict['properties'] = restated;
    strict['required'] = Object.keys(restated);
    strict['additionalProperties'] = false;
  }
  return strict;
}

/** A property that may be left out, said the only way a strict schema can say it. */
function nullable(schema: unknown): unknown {
  if (typeof schema !== 'object' || schema === null) return schema;
  const node = schema as Record<string, unknown>;
  const type = node['type'];
  const description = typeof node['description'] === 'string' ? `${node['description']} ` : '';
  return {
    ...node,
    type: Array.isArray(type) ? [...(type as unknown[]), 'null'] : [type, 'null'],
    description: `${description}Give null to leave it out.`,
  };
}

/** One forced, strict function call: the shape every request of this adapter has. */
function requestBody(
  instructions: string,
  input: string,
  tool: { readonly name: string; readonly description: string; readonly schema: unknown },
  maxOutputTokens: number,
): Record<string, unknown> {
  return {
    model: OPENAI_GENERATE_MODEL,
    instructions,
    input,
    tools: [
      {
        type: 'function',
        name: tool.name,
        description: tool.description,
        parameters: toStrictSchema(tool.schema),
        strict: true,
      },
    ],
    // Naming the tool rather than saying `auto` is what makes the structured answer a requirement
    // rather than a hope; one call, because there is one answer.
    tool_choice: { type: 'function', name: tool.name },
    parallel_tool_calls: false,
    max_output_tokens: maxOutputTokens,
    store: false,
  };
}

/**
 * The body of a draft call — the same prompt and the same fields the first adapter sends, so two
 * providers are asked one question.
 *
 * Exported so a unit test can assert what one request carries without a transport in the way.
 */
export function buildRequestBody(request: GenerationRequest): Record<string, unknown> {
  return requestBody(
    SYSTEM_PROMPT,
    buildUserPrompt(request),
    {
      name: DRAFT_TOOL_NAME,
      description: 'Record the drafted text for this teaching.',
      schema: buildToolSchema(request.kinds),
    },
    OPENAI_MAX_OUTPUT_TOKENS,
  );
}

/** The body of a chapter segmentation ([3.22.1](docs/project/prd.md)). */
export function buildChapterRequestBody(request: ChapterRequest): Record<string, unknown> {
  return requestBody(
    CHAPTER_SYSTEM_PROMPT,
    buildChapterUserPrompt(request),
    {
      name: CHAPTER_TOOL_NAME,
      description: 'Record the chapters of this teaching.',
      schema: CHAPTER_TOOL_SCHEMA,
    },
    OPENAI_MAX_LIST_OUTPUT_TOKENS,
  );
}

/** The body of a reflection call ([3.14.4](docs/project/prd.md)). */
export function buildReflectionRequestBody(request: ReflectionRequest): Record<string, unknown> {
  return requestBody(
    REFLECTION_SYSTEM_PROMPT,
    buildReflectionUserPrompt(request),
    {
      name: REFLECTION_TOOL_NAME,
      description: 'Record one self-reflection question per part of this teaching.',
      schema: REFLECTION_TOOL_SCHEMA,
    },
    OPENAI_MAX_LIST_OUTPUT_TOKENS,
  );
}

/**
 * A draft response, turned into the port's answer.
 *
 * Exported so the mapping is unit-testable against captured responses.
 */
export function mapResponse(body: string, kinds: readonly ReviewKind[]): GenerationResult {
  const response = parseProviderJson(body) as OpenAiResponse;
  const input = requireToolArguments(argumentsOf(response, DRAFT_TOOL_NAME), DRAFT_TOOL_NAME, 'there is no draft');
  return { drafts: readDraftArguments(input, kinds), promptVersion: PROMPT_VERSION, spend: spendOf(response) };
}

/** A segmentation's response, turned into the port's answer. */
export function mapChapterResponse(body: string): ChapterResult {
  const response = parseProviderJson(body) as OpenAiResponse;
  const input = requireToolArguments(
    argumentsOf(response, CHAPTER_TOOL_NAME),
    CHAPTER_TOOL_NAME,
    'there are no chapters',
  );
  return { chapters: readChapterArguments(input), promptVersion: CHAPTER_PROMPT_VERSION, spend: spendOf(response) };
}

/** A reflection call's response, turned into the port's answer. */
export function mapReflectionResponse(body: string): ReflectionResult {
  const response = parseProviderJson(body) as OpenAiResponse;
  const input = requireToolArguments(
    argumentsOf(response, REFLECTION_TOOL_NAME),
    REFLECTION_TOOL_NAME,
    'there are no questions',
  );
  return {
    reflections: readReflectionArguments(input),
    promptVersion: REFLECTION_PROMPT_VERSION,
    spend: spendOf(response),
  };
}

/**
 * **Everything vendor-shaped about the answer stops here**: the arguments of the named function
 * call, parsed, or `undefined` when the model called nothing — which the caller turns into the
 * failure that names the tool.
 *
 * Two refusals are this provider's own. A response that ran out of output tokens comes back
 * `incomplete` with half a function call in it, and half an answer is said to be that rather than
 * reported as bad JSON. And the arguments arrive as a *string* of JSON, so a string that does not
 * parse is a failure of the answer, not of the response.
 */
function argumentsOf(response: OpenAiResponse, toolName: string): unknown {
  if (response.status === 'incomplete') {
    const reason = response.incomplete_details?.reason ?? 'no reason given';
    throw new GenerationError(
      `The generation provider stopped before it had finished answering (${reason}), so there is ` +
        'nothing complete to record. Run this step again.',
    );
  }

  const call = (response.output ?? []).find(
    (item) => item.type === 'function_call' && item.name === toolName,
  );
  if (!call || typeof call.arguments !== 'string') return undefined;

  try {
    return JSON.parse(call.arguments) as unknown;
  } catch (cause) {
    throw new GenerationError(
      `The generation provider called ${toolName} with arguments that are not JSON. Run this step again.`,
      { cause },
    );
  }
}

/**
 * The five numbers a call cost.
 *
 * **Cached input is priced as cached input.** The provider reports how many of the input tokens it
 * served from its prompt cache, inside the input count rather than beside it, and bills those at a
 * twentieth of the rate — so a step re-run within the cache window costs what the ledger says it
 * cost, neither the full price nor nothing.
 */
function spendOf(response: OpenAiResponse): GenerationSpend {
  const inputTokens = response.usage?.input_tokens ?? 0;
  const outputTokens = response.usage?.output_tokens ?? 0;
  const cachedTokens = Math.min(inputTokens, response.usage?.input_tokens_details?.cached_tokens ?? 0);
  return {
    model: response.model ?? OPENAI_GENERATE_MODEL,
    // The model id the provider echoes is the only version statement in the response.
    modelVersion: response.model ?? OPENAI_GENERATE_MODEL,
    inputTokens,
    outputTokens,
    costUsd: costOf(inputTokens, outputTokens, cachedTokens),
    requestId: response.id ?? '',
  };
}

/** What this call cost. `cachedTokens` are the part of `inputTokens` served from the prompt cache. */
export function costOf(inputTokens: number, outputTokens: number, cachedTokens = 0): number {
  const usd =
    ((inputTokens - cachedTokens) / 1_000_000) * OPENAI_GENERATE_USD_PER_MILLION_INPUT +
    (cachedTokens / 1_000_000) * OPENAI_GENERATE_USD_PER_MILLION_CACHED_INPUT +
    (outputTokens / 1_000_000) * OPENAI_GENERATE_USD_PER_MILLION_OUTPUT;
  return Number(usd.toFixed(6));
}

/** Only the parts of the response this adapter reads. The rest is the provider's business. */
interface OpenAiResponse {
  readonly id?: string;
  readonly model?: string;
  readonly status?: string;
  readonly incomplete_details?: { readonly reason?: string } | null;
  readonly output?: readonly {
    readonly type?: string;
    readonly name?: string;
    readonly arguments?: unknown;
  }[];
  readonly usage?: {
    readonly input_tokens?: number;
    readonly output_tokens?: number;
    readonly input_tokens_details?: { readonly cached_tokens?: number };
  };
}
