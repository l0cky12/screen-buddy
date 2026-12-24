import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_REQUEST_BYTES } from "@screen-buddy/annotations";
import { GET, POST } from "./route";

const PNG = `data:image/png;base64,${btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(12).fill(0)))}`;
const JPEG_BYTES_AS_PNG = `data:image/png;base64,${btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xe0, ...new Array(12).fill(0)))}`;
const SERVER_OPENAI = "sk-server-OPENAI-secret";
const SERVER_ANTHROPIC = "sk-server-ANTHROPIC-secret";
const USER_KEY = "sk-user-supplied-secret";
const explanation = {
  answer: "Add the six squares.",
  annotations: [{ type: "pointer", x: 0.5, y: 0.5 }],
};
const SECRETS = [SERVER_OPENAI, SERVER_ANTHROPIC, USER_KEY];

let ip = 0;
const post = (
  body: unknown,
  { headers = {}, client }: { headers?: Record<string, string>; client?: string } = {},
) =>
  POST(
    new Request("http://localhost/api/explain", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": client ?? `10.0.0.${(ip += 1)}`,
        ...headers,
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
const valid = (overrides: Record<string, unknown> = {}) => ({
  provider: "openai",
  question: "What is this?",
  image: PNG,
  ...overrides,
});
const openAiReply = (text: string) =>
  Response.json({
    status: "completed",
    output: [{ type: "message", content: [{ type: "output_text", text }] }],
  });
const anthropicReply = (text: string) =>
  Response.json({ stop_reason: "end_turn", content: [{ type: "text", text }] });
const expectSafe = async (response: Response) => {
  expect(response.headers.get("cache-control")).toBe("no-store");
  const text = await response.clone().text();
  for (const secret of SECRETS) expect(text).not.toContain(secret);
  for (const [, value] of response.headers)
    for (const secret of SECRETS) expect(value).not.toContain(secret);
};

let fetcher: ReturnType<typeof vi.fn<typeof fetch>>;
beforeEach(() => {
  vi.stubEnv("OPENAI_API_KEY", SERVER_OPENAI);
  vi.stubEnv("ANTHROPIC_API_KEY", SERVER_ANTHROPIC);
  vi.stubEnv("SCREEN_BUDDY_OPENAI_MODEL", "");
  vi.stubEnv("SCREEN_BUDDY_ANTHROPIC_MODEL", "");
  fetcher = vi.fn<typeof fetch>(async () => openAiReply(JSON.stringify(explanation)));
  vi.stubGlobal("fetch", fetcher);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("GET /api/explain", () => {
  it("lists only providers with a server key, never the keys", async () => {
    const response = GET();
    await expectSafe(response);
    expect(await response.json()).toEqual({ providers: ["openai", "anthropic"] });
    vi.stubEnv("OPENAI_API_KEY", "  ");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect(await GET().json()).toEqual({ providers: [] });
    vi.stubEnv("ANTHROPIC_API_KEY", SERVER_ANTHROPIC);
    expect(await GET().json()).toEqual({ providers: ["anthropic"] });
  });
});

describe("POST /api/explain", () => {
  it("answers with the explanation using the server key and model override", async () => {
    vi.stubEnv("SCREEN_BUDDY_OPENAI_MODEL", "custom-model");
    const response = await post(valid());
    expect(response.status).toBe(200);
    await expectSafe(response);
    expect(await response.json()).toEqual(explanation);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(String(url)).toBe("https://api.openai.com/v1/responses");
    expect(new Headers(init!.headers).get("authorization")).toBe(`Bearer ${SERVER_OPENAI}`);
    expect(JSON.parse(String(init!.body))).toMatchObject({ model: "custom-model", store: false });
  });

  it("routes Anthropic requests with the Anthropic server key", async () => {
    fetcher.mockResolvedValueOnce(anthropicReply(JSON.stringify(explanation)));
    vi.stubEnv("SCREEN_BUDDY_ANTHROPIC_MODEL", "claude-custom");
    const response = await post(valid({ provider: "anthropic" }));
    expect(await response.json()).toEqual(explanation);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(String(url)).toBe("https://api.anthropic.com/v1/messages");
    expect(new Headers(init!.headers).get("x-api-key")).toBe(SERVER_ANTHROPIC);
    expect(JSON.parse(String(init!.body)).model).toBe("claude-custom");
  });

  it("prefers a bearer key over the server key and works without server keys", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    const response = await post(valid(), { headers: { authorization: `Bearer ${USER_KEY}` } });
    expect(response.status).toBe(200);
    expect(new Headers(fetcher.mock.calls[0]![1]!.headers).get("authorization")).toBe(
      `Bearer ${USER_KEY}`,
    );
    vi.stubEnv("OPENAI_API_KEY", SERVER_OPENAI);
    await post(valid(), { headers: { authorization: `Bearer ${USER_KEY}` } });
    expect(new Headers(fetcher.mock.calls[1]![1]!.headers).get("authorization")).toBe(
      `Bearer ${USER_KEY}`,
    );
  });

  it("asks for a key when none is configured", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    const response = await post(valid());
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: expect.stringContaining("API key") });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each(["Bearer", "Basic abcdefghij", "Bearer short", `Bearer ${USER_KEY} extra`])(
    "rejects malformed Authorization %j",
    async (authorization) => {
      const response = await post(valid(), { headers: { authorization } });
      expect(response.status).toBe(401);
      expect(fetcher).not.toHaveBeenCalled();
      await expectSafe(response);
    },
  );

  describe("request validation", () => {
    it.each([
      ["extra fields", valid({ extra: 1 })],
      ["an unknown provider", valid({ provider: "gemini" })],
      ["a missing question", { provider: "openai", image: PNG }],
      ["a blank question", valid({ question: " " })],
      ["a long question", valid({ question: "x".repeat(801) })],
      ["a remote image URL", valid({ image: "https://example.com/a.png" })],
      ["a GIF", valid({ image: "data:image/gif;base64,R0lGODlhAQABAAAAACw=" })],
      ["a MIME and content mismatch", valid({ image: JPEG_BYTES_AS_PNG })],
      ["an array", [valid()]],
      ["null", null],
      ["malformed JSON", "{nope"],
      ["invalid UTF-8", ""],
    ])("returns 400 for %s", async (_name, body) => {
      const response = await post(body);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: expect.any(String) });
      expect(fetcher).not.toHaveBeenCalled();
    });

    it("does not echo submitted values in validation errors", async () => {
      const response = await post(valid({ question: "SECRET-QUESTION", extra: "SECRET-EXTRA" }));
      const text = await response.text();
      expect(text).not.toContain("SECRET");
    });

    it("requires a JSON content type", async () => {
      const response = await post(JSON.stringify(valid()), {
        headers: { "content-type": "text/plain" },
      });
      expect(response.status).toBe(415);
    });

    it("rejects a declared oversized body", async () => {
      const response = await post(valid(), {
        headers: { "content-length": String(MAX_REQUEST_BYTES + 1) },
      });
      expect(response.status).toBe(413);
      expect(fetcher).not.toHaveBeenCalled();
    });

    it("caps a streamed body that declares no length", async () => {
      const chunk = new Uint8Array(1_000_000).fill(0x20);
      let pulls = 0;
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          pulls += 1;
          controller.enqueue(chunk);
        },
      });
      const response = await POST(
        new Request("http://localhost/api/explain", {
          method: "POST",
          headers: { "content-type": "application/json", "x-forwarded-for": "9.9.9.9" },
          body,
          duplex: "half",
        } as RequestInit),
      );
      expect(response.status).toBe(413);
      expect(pulls).toBeLessThan(10);
      expect(fetcher).not.toHaveBeenCalled();
    });
  });

  describe("provider failures", () => {
    it("reports a rejected user key as 401 without leaking it", async () => {
      fetcher.mockResolvedValueOnce(
        Response.json({ error: { message: `bad key ${USER_KEY}` } }, { status: 401 }),
      );
      const response = await post(valid(), { headers: { authorization: `Bearer ${USER_KEY}` } });
      expect(response.status).toBe(401);
      await expectSafe(response);
    });

    it("blames the server, not the visitor, when the server key is rejected", async () => {
      fetcher.mockResolvedValueOnce(
        Response.json({ error: { message: SERVER_OPENAI } }, { status: 401 }),
      );
      const response = await post(valid());
      expect(response.status).toBe(502);
      await expectSafe(response);
    });

    it.each([
      [429, 429],
      [500, 502],
      [400, 502],
    ])("maps provider status %i to %i", async (providerStatus, status) => {
      fetcher.mockResolvedValueOnce(
        new Response(`oops ${SERVER_OPENAI}`, { status: providerStatus }),
      );
      const response = await post(valid());
      expect(response.status).toBe(status);
      await expectSafe(response);
      expect(await response.json()).toEqual({ error: expect.any(String) });
    });

    it.each([
      ["non-JSON", new Response("<html>")],
      ["invalid explanation", openAiReply(JSON.stringify({ answer: "hi" }))],
      ["prose", openAiReply("Sure! Here is the answer")],
    ])("returns 502 for a %s provider reply", async (_name, providerResponse) => {
      fetcher.mockResolvedValueOnce(providerResponse);
      const response = await post(valid());
      expect(response.status).toBe(502);
      await expectSafe(response);
    });

    it("returns a friendly 502 when the network fails", async () => {
      fetcher.mockRejectedValueOnce(new TypeError(`failed ${SERVER_OPENAI}`));
      const response = await post(valid());
      expect(response.status).toBe(502);
      await expectSafe(response);
    });

    it("never logs", async () => {
      const spies = (["log", "info", "warn", "error", "debug"] as const).map((name) =>
        vi.spyOn(console, name).mockImplementation(() => undefined),
      );
      fetcher.mockRejectedValueOnce(new Error("boom"));
      await post(valid());
      await post(valid({ question: "" }));
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    });
  });

  describe("rate limiting", () => {
    it("limits server-key spending per client, not user-key calls", async () => {
      const client = "203.0.113.7";
      for (let i = 0; i < 10; i += 1) expect((await post(valid(), { client })).status).toBe(200);
      const limited = await post(valid(), { client });
      expect(limited.status).toBe(429);
      expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
      expect(await limited.json()).toEqual({ error: expect.any(String) });
      const own = await post(valid(), { client, headers: { authorization: `Bearer ${USER_KEY}` } });
      expect(own.status).toBe(200);
      expect(fetcher).toHaveBeenCalledTimes(11);
    });

    it("counts invalid requests as free but does not let failures leak a slot", async () => {
      const client = "203.0.113.8";
      for (let i = 0; i < 20; i += 1)
        expect((await post(valid({ question: "" }), { client })).status).toBe(400);
      fetcher.mockRejectedValue(new Error("down"));
      for (let i = 0; i < 4; i += 1) expect((await post(valid(), { client })).status).toBe(502);
      // Concurrency slots were released after each failure; only the per-client window remains.
      expect((await post(valid(), { client })).status).toBe(502);
    });
  });
});
