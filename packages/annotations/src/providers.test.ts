import { afterEach, describe, expect, it, vi } from "vitest";
import { buildVisionPrompt, type ExplainRequest } from "./index";
import {
  ANTHROPIC_ENDPOINT,
  DEFAULT_MODELS,
  explainThrough,
  inspectImage,
  OPENAI_ENDPOINT,
  parseExplanation,
  ProviderError,
  requestExplanation,
  type Send,
} from "./providers";

const dataUrl = (type: string, bytes: number[]) =>
  `data:${type};base64,${btoa(String.fromCharCode(...bytes, ...new Array(12).fill(0)))}`;
const PNG = dataUrl("image/png", [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG = dataUrl("image/jpeg", [0xff, 0xd8, 0xff, 0xe0]);
const WEBP = dataUrl("image/webp", [0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]);

const KEY = "sk-test-SECRET-key-1234";
const explanation = {
  answer: "Add the six squares.",
  annotations: [{ type: "pointer", x: 0.5, y: 0.5 }],
};
const request = (overrides: Partial<ExplainRequest> = {}): ExplainRequest => ({
  provider: "openai",
  question: "How do I find the surface area?",
  image: PNG,
  ...overrides,
});

const openAiReply = (text: string) => ({
  status: "completed",
  output: [
    { type: "reasoning", summary: [] },
    { type: "message", content: [{ type: "output_text", text }] },
  ],
});
const anthropicReply = (text: string, stop_reason = "end_turn") => ({
  stop_reason,
  content: [
    { type: "thinking", thinking: "hmm" },
    { type: "text", text },
  ],
});
const reply = (body: unknown, status = 200) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
const mockFetch = (...responses: Array<Response | Error>) =>
  vi.fn<typeof fetch>(async () => {
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return next ?? reply({}, 500);
  });
const fail = async (promise: Promise<unknown>): Promise<ProviderError> => {
  const error = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(ProviderError);
  return error as ProviderError;
};
const sent = (fetcher: ReturnType<typeof mockFetch>) => {
  const [url, init] = fetcher.mock.calls[0]!;
  return {
    url: String(url),
    init: init!,
    headers: new Headers(init!.headers),
    body: JSON.parse(String(init!.body)) as Record<string, unknown>,
  };
};

afterEach(() => vi.restoreAllMocks());

describe("requestExplanation with OpenAI", () => {
  it("sends one stateless vision request to the fixed endpoint", async () => {
    const fetcher = mockFetch(reply(openAiReply(JSON.stringify(explanation))));
    await expect(requestExplanation(request(), { apiKey: KEY, fetch: fetcher })).resolves.toEqual(
      explanation,
    );
    const call = sent(fetcher);
    expect(call.url).toBe(OPENAI_ENDPOINT);
    expect(call.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(call.init.redirect).toBe("error");
    expect(call.body).toMatchObject({
      model: DEFAULT_MODELS.openai,
      instructions: buildVisionPrompt(),
      store: false,
      text: { format: { type: "json_object" } },
    });
    expect(JSON.stringify(call.body.input)).toContain(PNG);
    expect(JSON.stringify(call.body.input)).toContain("How do I find the surface area?");
    expect(JSON.stringify(call.body.input)).not.toContain("Screen Buddy, a patient tutor");
  });

  it("uses the model override and accepts a fenced reply", async () => {
    const fetcher = mockFetch(
      reply(openAiReply("```json\n" + JSON.stringify(explanation) + "\n```")),
    );
    await requestExplanation(request(), { apiKey: KEY, model: " my-model_1 ", fetch: fetcher });
    expect(sent(fetcher).body.model).toBe("my-model_1");
  });

  it("uses globalThis.fetch when none is injected", async () => {
    const fetcher = mockFetch(reply(openAiReply(JSON.stringify(explanation))));
    vi.stubGlobal("fetch", fetcher);
    try {
      await requestExplanation(request(), { apiKey: KEY });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it.each([
    [
      "refusal",
      {
        status: "completed",
        output: [{ type: "message", content: [{ type: "refusal", refusal: "no" }] }],
      },
    ],
    ["incomplete", { ...openAiReply(JSON.stringify(explanation)), status: "incomplete" }],
    ["empty output", { status: "completed", output: [] }],
    ["not an object", []],
  ])("rejects a %s reply", async (_name, body) => {
    const error = await fail(
      requestExplanation(request(), { apiKey: KEY, fetch: mockFetch(reply(body)) }),
    );
    expect(error.status).toBe(502);
  });
});

describe("requestExplanation with Anthropic", () => {
  it("sends the system prompt separately with a base64 image", async () => {
    const fetcher = mockFetch(reply(anthropicReply(JSON.stringify(explanation))));
    await expect(
      requestExplanation(request({ provider: "anthropic", image: JPEG }), {
        apiKey: KEY,
        fetch: fetcher,
      }),
    ).resolves.toEqual(explanation);
    const call = sent(fetcher);
    expect(call.url).toBe(ANTHROPIC_ENDPOINT);
    expect(call.headers.get("x-api-key")).toBe(KEY);
    expect(call.headers.get("anthropic-version")).toBe("2023-06-01");
    expect(call.headers.has("authorization")).toBe(false);
    expect(call.body.model).toBe(DEFAULT_MODELS.anthropic);
    expect(call.body.system).toBe(buildVisionPrompt());
    const [message] = call.body.messages as Array<{ content: Array<Record<string, unknown>> }>;
    expect(message!.content[0]).toMatchObject({
      type: "image",
      source: { type: "base64", media_type: "image/jpeg", data: JPEG.split(",")[1] },
    });
    expect(String(message!.content[1]!.text)).toContain("How do I find the surface area?");
  });

  it("accepts WebP", async () => {
    const fetcher = mockFetch(reply(anthropicReply(JSON.stringify(explanation))));
    await requestExplanation(request({ provider: "anthropic", image: WEBP }), {
      apiKey: KEY,
      fetch: fetcher,
    });
    expect(JSON.stringify(sent(fetcher).body)).toContain("image/webp");
  });

  it.each([
    ["a refusal", anthropicReply("", "refusal")],
    ["a truncated reply", anthropicReply('{"answer":"cut', "max_tokens")],
    ["no text", { stop_reason: "end_turn", content: [{ type: "thinking" }] }],
  ])("rejects %s", async (_name, body) => {
    const error = await fail(
      requestExplanation(request({ provider: "anthropic" }), {
        apiKey: KEY,
        fetch: mockFetch(reply(body)),
      }),
    );
    expect(error.status).toBe(502);
  });
});

describe("parseExplanation", () => {
  it("accepts plain and fenced JSON", () => {
    expect(parseExplanation(` ${JSON.stringify(explanation)} `)).toEqual(explanation);
    expect(parseExplanation("```\n" + JSON.stringify(explanation) + "```")).toEqual(explanation);
  });

  it.each([
    "Here you go: " + JSON.stringify(explanation),
    "```json\n" + JSON.stringify(explanation) + "\n```\nHope that helps!",
    "{not json",
    JSON.stringify({ ...explanation, extra: true }),
    JSON.stringify({ answer: "", annotations: [] }),
    JSON.stringify({
      answer: "ok",
      annotations: [{ type: "box", x: 0.9, y: 0.9, width: 0.5, height: 0.5 }],
    }),
    JSON.stringify({ answer: "ok", annotations: [{ type: "pointer", x: 2, y: 0 }] }),
    "null",
    "",
  ])("rejects %j", (text) => {
    expect(() => parseExplanation(text)).toThrow(ProviderError);
  });
});

describe("provider failures", () => {
  it.each([
    [401, 401],
    [403, 401],
    [429, 429],
    [408, 504],
    [504, 504],
    [404, 502],
    [400, 502],
    [422, 502],
    [500, 502],
    [503, 502],
  ])("maps provider status %i to %i", async (providerStatus, status) => {
    const error = await fail(
      requestExplanation(request(), { apiKey: KEY, fetch: mockFetch(reply({}, providerStatus)) }),
    );
    expect(error).toMatchObject({ status, providerStatus });
  });

  it("never copies provider output, the key or the question into the error", async () => {
    const body = {
      error: { message: `Incorrect API key provided: ${KEY}`, echo: "How do I find" },
    };
    const failures = [
      await fail(
        requestExplanation(request(), { apiKey: KEY, fetch: mockFetch(reply(body, 401)) }),
      ),
      await fail(
        requestExplanation(request(), { apiKey: KEY, fetch: mockFetch(reply(body, 500)) }),
      ),
      await fail(
        requestExplanation(request(), {
          apiKey: KEY,
          fetch: mockFetch(new TypeError(`connect failed for ${KEY} https://evil.example`)),
        }),
      ),
      await fail(
        requestExplanation(request(), {
          apiKey: KEY,
          fetch: mockFetch(reply(openAiReply(`not json ${KEY} How do I find`))),
        }),
      ),
    ];
    for (const error of failures) {
      const everything = [
        error.message,
        error.name,
        error.stack?.split("\n")[0],
        JSON.stringify(error),
      ].join(" ");
      expect(everything).not.toContain(KEY);
      expect(everything).not.toContain("How do I find");
      expect(everything).not.toContain("evil.example");
      expect(error.message.length).toBeLessThan(160);
      expect(error.cause).toBeUndefined();
    }
  });

  it("does not log anything", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation(() => undefined),
    );
    await requestExplanation(request(), {
      apiKey: KEY,
      fetch: mockFetch(reply(openAiReply(JSON.stringify(explanation)))),
    });
    await fail(requestExplanation(request(), { apiKey: KEY, fetch: mockFetch(reply({}, 500)) }));
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

  it("rejects redirects", async () => {
    const redirect = new Response(null, {
      status: 302,
      headers: { location: "https://evil.example/" },
    });
    const error = await fail(
      requestExplanation(request(), { apiKey: KEY, fetch: mockFetch(redirect) }),
    );
    expect(error.status).toBe(502);
    const followed = Object.defineProperty(
      reply(openAiReply(JSON.stringify(explanation))),
      "redirected",
      {
        value: true,
      },
    );
    await fail(requestExplanation(request(), { apiKey: KEY, fetch: mockFetch(followed) }));
  });

  it("caps the response body even without a Content-Length", async () => {
    const chunk = new Uint8Array(400_000).fill(0x20);
    let pulls = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(chunk);
      },
    });
    const error = await fail(
      requestExplanation(request(), {
        apiKey: KEY,
        fetch: mockFetch(new Response(body, { status: 200 })),
      }),
    );
    expect(error.status).toBe(502);
    expect(pulls).toBeLessThan(10);
  });

  it("reports caller cancellation and timeouts distinctly", async () => {
    const controller = new AbortController();
    const hang = vi.fn<typeof fetch>(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          const abort = () => reject(new DOMException("aborted", "AbortError"));
          if (init!.signal!.aborted) abort();
          else init!.signal!.addEventListener("abort", abort);
        }),
    );
    const pending = fail(
      requestExplanation(request(), { apiKey: KEY, fetch: hang, signal: controller.signal }),
    );
    controller.abort();
    expect((await pending).status).toBe(499);

    const expired = new AbortController();
    expired.abort();
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(expired.signal);
    const error = await fail(requestExplanation(request(), { apiKey: KEY, fetch: hang }));
    expect(error.status).toBe(504);
  });
});

describe("input validation", () => {
  const never = () => mockFetch(reply({}));

  it.each([
    ["an empty key", ""],
    ["a short key", "abc"],
    ["a key with a newline", "sk-abcdefgh\nX-Evil: 1"],
    ["a key with a space", "sk-abc defgh"],
    ["a non-string key", undefined as unknown as string],
  ])("rejects %s before any network call", async (_name, apiKey) => {
    const fetcher = never();
    const error = await fail(requestExplanation(request(), { apiKey, fetch: fetcher }));
    expect(error.status).toBe(401);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each(["a b", "https://evil.example/x", "-lead", "a".repeat(101), "m\nx"])(
    "rejects model %j",
    async (model) => {
      const fetcher = never();
      const error = await fail(
        requestExplanation(request(), { apiKey: KEY, model, fetch: fetcher }),
      );
      expect(error.status).toBe(400);
      expect(fetcher).not.toHaveBeenCalled();
    },
  );

  it.each([
    { provider: "other" },
    { question: "   " },
    { question: "x".repeat(801) },
    { image: "https://example.com/a.png" },
    { image: "data:image/gif;base64,R0lGODlhAQABAAAAACw=" },
    { image: "data:image/png;base64,@@@@" },
    { image: JPEG.replace("image/jpeg", "image/png") },
    { image: PNG.replace("image/png", "image/webp") },
  ] as unknown as Array<Partial<ExplainRequest>>)("rejects request %j", async (overrides) => {
    const fetcher = never();
    const error = await fail(
      requestExplanation(request(overrides), { apiKey: KEY, fetch: fetcher }),
    );
    expect(error.status).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("inspectImage", () => {
  it("returns the media type and base64 data when the bytes match", () => {
    expect(inspectImage(PNG)).toEqual({ mediaType: "image/png", data: PNG.split(",")[1] });
    expect(inspectImage(JPEG)?.mediaType).toBe("image/jpeg");
    expect(inspectImage(WEBP)?.mediaType).toBe("image/webp");
  });

  it("returns null for mismatches and malformed input", () => {
    expect(inspectImage(PNG.replace("png", "jpeg"))).toBeNull();
    expect(inspectImage(WEBP.replace("webp", "png"))).toBeNull();
    expect(inspectImage("data:image/png;base64,AAAA")).toBeNull();
    expect(inspectImage("data:text/html;base64," + btoa("<script>alert(1)</script>"))).toBeNull();
    expect(inspectImage("")).toBeNull();
  });
});

describe("explainThrough", () => {
  it("hands the host a finished request and checks the reply like any other", async () => {
    const send = vi.fn<Send>(async () => reply(anthropicReply(JSON.stringify(explanation))));
    await expect(explainThrough(request({ provider: "anthropic" }), send)).resolves.toEqual(
      explanation,
    );
    const [provider, body] = send.mock.calls[0]!;
    expect(provider).toBe("anthropic");
    expect(JSON.parse(body)).toMatchObject({ model: DEFAULT_MODELS.anthropic });

    const refused = await fail(explainThrough(request(), async () => reply({}, 401)));
    expect(refused.status).toBe(401);
  });
});
