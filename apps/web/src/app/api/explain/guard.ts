import { MAX_REQUEST_BYTES } from "@screen-buddy/annotations";

/** An error whose message is safe to return to the browser. */
export class HttpError extends Error {
  readonly status: number;
  readonly headers: Record<string, string>;

  constructor(message: string, status: number, headers: Record<string, string> = {}) {
    super(message);
    this.status = status;
    this.headers = headers;
  }
}

const KEY_PATTERN = /^[\x21-\x7e]{8,512}$/;

/** Reads a bearer key from the Authorization header. Returns null when there is no header. */
export function bearerKey(header: string | null): string | null {
  if (header === null) return null;
  const match = /^Bearer[ \t]+(\S+)[ \t]*$/i.exec(header);
  const key = match?.[1];
  if (!key || !KEY_PATTERN.test(key)) throw new HttpError("The API key looks invalid.", 401);
  return key;
}

/** Returns a trimmed server key, ignoring unset, blank or malformed values. */
export function serverKey(value: string | undefined): string | null {
  const key = value?.trim();
  return key && KEY_PATTERN.test(key) ? key : null;
}

/** Reads and parses the JSON body, enforcing the size cap on the bytes actually received. */
export async function readJsonBody(request: Request): Promise<unknown> {
  const type = request.headers.get("content-type") ?? "";
  if (!/^application\/json\s*(;|$)/i.test(type)) {
    throw new HttpError("Send the request as JSON.", 415);
  }
  const tooLarge = () => new HttpError("That screenshot is too large. Try a smaller one.", 413);
  const declared = request.headers.get("content-length");
  if (declared !== null && Number(declared) > MAX_REQUEST_BYTES) throw tooLarge();

  const reader = request.body?.getReader();
  if (!reader) throw new HttpError("Send a JSON body.", 400);
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_REQUEST_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new HttpError("The request was not valid JSON.", 400);
  }
}

const WINDOW_MS = 60_000;
const PER_CLIENT_LIMIT = 10;
const GLOBAL_LIMIT = 60;
const MAX_CLIENTS = 1000;
const MAX_CONCURRENT = 4;

/**
 * Best-effort, per-process limiter for requests that spend server keys. State is in memory, so it
 * resets on restart and is not shared across instances. The global cap and the tracked-client cap
 * keep it bounded even when clients spoof forwarding headers.
 */
export class SpendLimiter {
  private readonly clients = new Map<string, number[]>();
  private all: number[] = [];
  private inFlight = 0;

  constructor(private readonly now: () => number = Date.now) {}

  /** Returns a release function, or throws a 429 {@link HttpError}. */
  acquire(client: string): () => void {
    const now = this.now();
    this.all = this.all.filter((time) => now - time < WINDOW_MS);
    const recent = (this.clients.get(client) ?? []).filter((time) => now - time < WINDOW_MS);
    const [oldest] = recent.length >= PER_CLIENT_LIMIT ? recent : this.all;
    if (
      this.inFlight >= MAX_CONCURRENT ||
      recent.length >= PER_CLIENT_LIMIT ||
      this.all.length >= GLOBAL_LIMIT
    ) {
      const wait = oldest === undefined ? 5 : Math.ceil((oldest + WINDOW_MS - now) / 1000);
      throw new HttpError("Screen Buddy is busy. Please try again in a moment.", 429, {
        "Retry-After": String(Math.max(1, Math.min(60, wait))),
      });
    }
    recent.push(now);
    this.clients.delete(client);
    this.clients.set(client, recent);
    this.all.push(now);
    while (this.clients.size > MAX_CLIENTS) {
      const eldest = this.clients.keys().next().value;
      if (eldest === undefined) break;
      this.clients.delete(eldest);
    }
    this.inFlight += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.inFlight -= 1;
    };
  }
}

/** Identifies the caller by proxy headers when present. Spoofable, so only a soft signal. */
export function clientId(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return (forwarded || headers.get("x-real-ip")?.trim() || "unknown").slice(0, 64);
}
