import type { AiError, AiEvent, OutputParser } from "./index.ts";

export type Json = Record<string, unknown>;

/**
 * Builds a parser for CLIs that print one JSON object per line. `line` turns a parsed object
 * into events; `end` runs once at exit. Non-JSON lines go to `text` (CLIs print banners and
 * plain-text errors to stdout).
 */
export function jsonLines(handlers: {
  line(value: Json): AiEvent[];
  text?(line: string): void;
  end(exit: { code: number | null; stderr: string }): AiEvent[];
}): OutputParser {
  let buffer = "";
  const take = (line: string): AiEvent[] => {
    const trimmed = line.trim();
    if (!trimmed) return [];
    let value: unknown;
    try {
      value = JSON.parse(trimmed);
    } catch {
      handlers.text?.(trimmed);
      return [];
    }
    return value && typeof value === "object" && !Array.isArray(value)
      ? handlers.line(value as Json)
      : [];
  };
  return {
    push(chunk) {
      buffer += chunk;
      // Rescanning the buffer on every chunk is quadratic on long lines (Grok echoes an image
      // as one 170 KB line), so split only when the new chunk ends a line.
      if (!chunk.includes("\n")) return [];
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      return lines.flatMap(take);
    },
    finish(exit) {
      const rest = take(buffer);
      buffer = "";
      return [...rest, ...handlers.end(exit)];
    },
  };
}

export const str = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;
export const obj = (value: unknown): Json | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : undefined;

const SIGNED_OUT =
  /not logged in|please run \/login|log ?in (again|required)|sign in|authenticat|unauthori[sz]ed|invalid api key|oauth token|credentials? (not found|missing|expired)|\b401\b/i;
const LIMITED = /usage limit|rate limit|rate_limit|too many requests|quota|\b429\b|hit your limit/i;
const RETRY = /(?:try again|resets?|retry) (?:at|after|in) ([^.]+)/i;

/** Maps CLI wording to an error kind. Exit codes alone don't tell these apart. */
export function classify(detail: string, status?: number): AiError {
  const text = detail.trim() || "The CLI failed without a message.";
  const retryAt = RETRY.exec(text)?.[1]?.trim();
  if (status === 429 || LIMITED.test(text))
    return { kind: "rate_limited", detail: text, ...(retryAt ? { retryAt } : {}) };
  if (status === 401 || status === 403 || SIGNED_OUT.test(text))
    return { kind: "not_signed_in", detail: text };
  return { kind: "failed", detail: text };
}

export const fail = (detail: string, status?: number): AiEvent => ({
  type: "error",
  error: classify(detail, status),
});

export function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
