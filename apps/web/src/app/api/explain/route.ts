import { explainRequestSchema, providers, type Provider } from "@screen-buddy/annotations";
import {
  inspectImage,
  ProviderError,
  requestExplanation,
} from "@screen-buddy/annotations/providers";
import { bearerKey, clientId, HttpError, readJsonBody, serverKey, SpendLimiter } from "./guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ENV = {
  openai: { key: "OPENAI_API_KEY", model: "SCREEN_BUDDY_OPENAI_MODEL" },
  anthropic: { key: "ANTHROPIC_API_KEY", model: "SCREEN_BUDDY_ANTHROPIC_MODEL" },
} as const satisfies Record<Provider, { key: string; model: string }>;

const limiter = new SpendLimiter();

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers },
  });
}

export function GET(): Response {
  return json({ providers: providers.filter((name) => serverKey(process.env[ENV[name].key])) });
}

export async function POST(request: Request): Promise<Response> {
  let release: (() => void) | undefined;
  try {
    const userKey = bearerKey(request.headers.get("authorization"));
    const body = explainRequestSchema.safeParse(await readJsonBody(request));
    const image = body.success ? inspectImage(body.data.image) : null;
    if (!body.success || !image) {
      throw new HttpError(
        "Send a provider, a question of up to 800 characters and a PNG, JPEG or WebP screenshot.",
        400,
      );
    }
    const { provider } = body.data;
    const env = ENV[provider];
    const apiKey = userKey ?? serverKey(process.env[env.key]);
    if (!apiKey) {
      throw new HttpError("Add your own API key in settings to use this provider.", 401);
    }
    if (!userKey) release = limiter.acquire(clientId(request.headers));
    const model = process.env[env.model]?.trim() || undefined;

    const explanation = await requestExplanation(body.data, {
      apiKey,
      ...(model ? { model } : {}),
      signal: request.signal,
    });
    return json(explanation);
  } catch (error) {
    if (error instanceof HttpError)
      return json({ error: error.message }, error.status, error.headers);
    if (error instanceof ProviderError) {
      // A rejected server-side key is the operator's problem, not the visitor's.
      if (error.status === 401 && !request.headers.has("authorization")) {
        return json({ error: "The AI provider is not set up correctly on this server." }, 502);
      }
      return json({ error: error.message }, error.status);
    }
    return json({ error: "Something went wrong. Please try again." }, 500);
  } finally {
    release?.();
  }
}
