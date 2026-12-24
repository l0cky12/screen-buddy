/* global URL, Request, Response */
// Preload only in Playwright's Next server. Even if the browser skips request
// interception, a sample image or fake key must never reach a real provider.
const localFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return localFetch(input, init);
  const request = new Request(input, init);
  const openai = url.href === "https://api.openai.com/v1/responses";
  const anthropic = url.href === "https://api.anthropic.com/v1/messages";
  if (!openai && !anthropic) throw new Error("External requests are disabled in browser tests.");
  const key = openai ? request.headers.get("authorization") : request.headers.get("x-api-key");
  if (key !== (openai ? "Bearer screen-buddy-fixture" : "screen-buddy-fixture")) {
    return Response.json({ error: "This request missed the test fixture." }, { status: 401 });
  }
  const body = await request.json();
  const image = openai
    ? body.input[0].content[1].image_url
    : body.messages[0].content[0].source.data;
  if (!image) return Response.json({}, { status: 400 });
  const text = JSON.stringify({
    answer: "Local test reply for " + (openai ? "OpenAI" : "Anthropic"),
    annotations: [{ type: "pointer", x: 0.3, y: 0.6 }],
  });
  return Response.json(
    openai
      ? { output: [{ type: "message", content: [{ type: "output_text", text }] }] }
      : { content: [{ type: "text", text }], stop_reason: "end_turn" },
  );
};
