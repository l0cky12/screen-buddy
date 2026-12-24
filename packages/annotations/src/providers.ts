import {
  buildVisionPrompt,
  explainRequestSchema,
  explanationSchema,
  type ExplainRequest,
  type Explanation,
  type Provider,
} from "./index";

export const DEFAULT_MODELS = {
  openai: "gpt-6-luna",
  anthropic: "claude-haiku-5-5",
} as const satisfies Record<Provider, string>;

export const OPENAI_ENDPOINT = "https://api.openai.com/v1/responses";
export const ANTHROPIC_ENDPOINT = "https://api.anthropic.com/v1/messages";

/** Overall provider call budget, including reading the response body. */
export const PROVIDER_TIMEOUT_MS = 55_000;
const MAX_RESPONSE_BYTES = 1_000_000;
const MAX_OUTPUT_TOKENS = 6000;
const KEY_PATTERN = /^[\x21-\x7e]{8,512}$/;
const MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;

export type ExplainOptions = {
  apiKey: string;
  model?: string;
  fetch?: typeof fetch;
  signal?: AbortSignal;
};

/**
 * A failure that is safe to show to a person: the message is fixed, friendly and
 * never contains provider output, request data or credentials.
 */
export class ProviderError extends Error {
  readonly status: number;
  readonly providerStatus: number | undefined;

  constructor(message: string, status: number, providerStatus?: number) {
    super(message);
    this.name = "ProviderError";
    this.status = status;
    this.providerStatus = providerStatus;
  }
}

const badAnswer = () =>
  new ProviderError(
    "The AI sent back an answer Screen Buddy could not read. Please try again.",
    502,
  );

function statusError(providerStatus: number): ProviderError {
  if (providerStatus === 401 || providerStatus === 403) {
    return new ProviderError(
      "The provider rejected this API key. Check the key and try again.",
      401,
      providerStatus,
    );
  }
  if (providerStatus === 429) {
    return new ProviderError(
      "The provider is busy or this key reached its limit. Wait a moment and try again.",
      429,
      providerStatus,
    );
  }
  if (providerStatus === 408 || providerStatus === 504) {
    return new ProviderError(
      "The AI took too long to answer. Please try again.",
      504,
      providerStatus,
    );
  }
  if (providerStatus === 404) {
    return new ProviderError("The AI model is not available right now.", 502, providerStatus);
  }
  if (providerStatus >= 500) {
    return new ProviderError(
      "The AI provider is having trouble. Please try again soon.",
      502,
      providerStatus,
    );
  }
  return new ProviderError(
    "The AI provider could not process this request. Try a smaller or clearer screenshot.",
    502,
    providerStatus,
  );
}

const SIGNATURES: Record<string, (bytes: Uint8Array) => boolean> = {
  "image/png": (b) =>
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => b[index] === byte),
  "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  "image/webp": (b) =>
    [0x52, 0x49, 0x46, 0x46].every((byte, index) => b[index] === byte) &&
    [0x57, 0x45, 0x42, 0x50].every((byte, index) => b[8 + index] === byte),
};

/**
 * Splits a validated data URL and checks that the file's leading bytes match the declared MIME
 * type. Returns null when the data URL is malformed or the content is a different format.
 */
export function inspectImage(image: string): { mediaType: string; data: string } | null {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([a-zA-Z0-9+/]+={0,2})$/.exec(image);
  const mediaType = match?.[1];
  const data = match?.[2];
  if (!mediaType || !data || data.length < 16) return null;
  let head: Uint8Array;
  try {
    head = Uint8Array.from(atob(data.slice(0, 16)), (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
  return SIGNATURES[mediaType]?.(head) ? { mediaType, data } : null;
}

async function readBoundedText(response: Response): Promise<string> {
  const declared = Number(response.headers.get("content-length"));
  if (declared > MAX_RESPONSE_BYTES) throw badAnswer();
  if (!response.body) {
    const text = await response.text();
    if (text.length > MAX_RESPONSE_BYTES) throw badAnswer();
    return text;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_RESPONSE_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw badAnswer();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function openAiText(body: unknown): string {
  if (!isRecord(body) || body.status === "incomplete" || body.error) throw badAnswer();
  const output = Array.isArray(body.output) ? body.output : [];
  let text = "";
  for (const item of output) {
    if (!isRecord(item) || item.type !== "message" || !Array.isArray(item.content)) continue;
    for (const part of item.content) {
      if (!isRecord(part)) continue;
      if (part.type === "refusal") throw refusal();
      if (part.type === "output_text" && typeof part.text === "string") text += part.text;
    }
  }
  return text;
}

function anthropicText(body: unknown): string {
  if (!isRecord(body)) throw badAnswer();
  if (body.stop_reason === "refusal") throw refusal();
  if (body.stop_reason === "max_tokens") throw badAnswer();
  const content = Array.isArray(body.content) ? body.content : [];
  let text = "";
  for (const part of content) {
    if (isRecord(part) && part.type === "text" && typeof part.text === "string") text += part.text;
  }
  return text;
}

const refusal = () =>
  new ProviderError(
    "The AI declined to answer this one. Try a different question or screenshot.",
    502,
  );

/** Parses a model reply as strict JSON, tolerating one surrounding Markdown code fence. */
export function parseExplanation(text: string): Explanation {
  let source = text.trim();
  const fenced = /^```[a-zA-Z]*[ \t]*\r?\n([\s\S]*?)\r?\n?```$/.exec(source);
  if (fenced?.[1] !== undefined) source = fenced[1].trim();
  let json: unknown;
  try {
    json = JSON.parse(source);
  } catch {
    throw badAnswer();
  }
  const result = explanationSchema.safeParse(json);
  if (!result.success) throw badAnswer();
  return result.data;
}

type Call = { url: string; headers: Record<string, string>; body: unknown };

function buildCall(
  provider: Provider,
  request: ExplainRequest,
  image: { mediaType: string; data: string },
  options: { apiKey: string; model: string },
): Call {
  const system = buildVisionPrompt();
  const question = `Student question:\n${request.question}`;
  if (provider === "openai") {
    return {
      url: OPENAI_ENDPOINT,
      headers: { authorization: `Bearer ${options.apiKey}` },
      body: {
        model: options.model,
        instructions: system,
        input: [
          {
            role: "user",
            content: [
              { type: "input_text", text: question },
              { type: "input_image", image_url: request.image },
            ],
          },
        ],
        text: { format: { type: "json_object" } },
        max_output_tokens: MAX_OUTPUT_TOKENS,
        store: false,
      },
    };
  }
  return {
    url: ANTHROPIC_ENDPOINT,
    headers: { "x-api-key": options.apiKey, "anthropic-version": "2023-06-01" },
    body: {
      model: options.model,
      max_tokens: MAX_OUTPUT_TOKENS,
      system,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image",
              source: { type: "base64", media_type: image.mediaType, data: image.data },
            },
            { type: "text", text: question },
          ],
        },
      ],
    },
  };
}

/**
 * Asks OpenAI or Anthropic to explain an image and returns validated teaching annotations.
 * Pass `fetch` to route the call through another HTTP client (for example Tauri's).
 * Throws {@link ProviderError} for every failure.
 */
export async function requestExplanation(
  request: ExplainRequest,
  options: ExplainOptions,
): Promise<Explanation> {
  const parsed = explainRequestSchema.safeParse(request);
  if (!parsed.success) {
    throw new ProviderError("Screen Buddy could not read that question or image.", 400);
  }
  const { provider } = parsed.data;
  const image = inspectImage(parsed.data.image);
  if (!image) throw new ProviderError("Use a PNG, JPEG or WebP screenshot.", 400);

  const apiKey = typeof options.apiKey === "string" ? options.apiKey.trim() : "";
  if (!KEY_PATTERN.test(apiKey)) throw new ProviderError("Add a valid API key first.", 401);
  const model = options.model?.trim() || DEFAULT_MODELS[provider];
  if (!MODEL_PATTERN.test(model)) throw new ProviderError("That model name is not valid.", 400);

  const call = buildCall(provider, parsed.data, image, { apiKey, model });
  const timeout = AbortSignal.timeout(PROVIDER_TIMEOUT_MS);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  const send = options.fetch ?? ((input, init) => globalThis.fetch(input, init));

  try {
    const response = await send(call.url, {
      method: "POST",
      headers: { ...call.headers, "content-type": "application/json" },
      body: JSON.stringify(call.body),
      redirect: "error",
      signal,
    });
    if (response.redirected || (response.status >= 300 && response.status < 400)) {
      await response.body?.cancel().catch(() => undefined);
      throw new ProviderError("The AI provider sent an unexpected response.", 502, response.status);
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw statusError(response.status);
    }
    const text = await readBoundedText(response);
    let envelope: unknown;
    try {
      envelope = JSON.parse(text);
    } catch {
      throw badAnswer();
    }
    return parseExplanation(provider === "openai" ? openAiText(envelope) : anthropicText(envelope));
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    if (options.signal?.aborted) throw new ProviderError("The request was cancelled.", 499);
    if (timeout.aborted) {
      throw new ProviderError("The AI took too long to answer. Please try again.", 504);
    }
    throw new ProviderError(
      "Screen Buddy could not reach the AI provider. Check your connection and try again.",
      502,
    );
  }
}
