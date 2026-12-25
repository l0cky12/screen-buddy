import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

// The visuals window in the production desktop bundle, under the app's real CSP. Only Tauri's native
// transport is fake: the CLI stream replays recorded transcripts, the voice returns tones of the
// lengths measured from Windows SAPI, and the picture is a real Codex image.

const desktop = "http://127.0.0.1:18308";
const repo = new URL("../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, repo), "utf8");
const json = <T>(path: string) => JSON.parse(read(path)) as T;

type Transcript = { stdout: string; stderr: string; exitCode: number | null };
type Queue = {
  cli: Transcript[];
  voice: number[][];
  picture: { base64: string; width: number; height: number } | null;
};

/** The real Codex text transcript with its answer swapped for a recorded model output. */
function codexAnswer(answer: string): Transcript {
  const real = json<Transcript>("packages/ai/fixtures/codex/text.json");
  const stdout = real.stdout
    .split("\n")
    .map((line) => {
      if (!line.includes('"agent_message"')) return line;
      const event = JSON.parse(line) as { item: { text: string } };
      event.item.text = answer;
      return JSON.stringify(event);
    })
    .join("\n");
  return { ...real, stdout };
}

const csp = json<{ app: { security: { csp: string } } }>("apps/desktop/src-tauri/tauri.conf.json")
  .app.security.csp;

async function openVisuals(page: Page) {
  // Serve the page with the CSP the packaged app uses, so blob: video, fonts and Mermaid are held to it.
  await page.route(`${desktop}/`, async (route) => {
    const response = await route.fetch();
    const meta = `<meta http-equiv="Content-Security-Policy" content="${csp.replace(/"/g, "&quot;")}">`;
    await route.fulfill({
      response,
      body: (await response.text()).replace("<head>", `<head>${meta}`),
    });
  });
  await page.addInitScript(() => {
    type Callback = (message: unknown) => void;
    const callbacks = new Map<number, Callback>();
    let nextId = 1;
    const queue: Queue = { cli: [], voice: [], picture: null };
    const calls: { command: string; args: unknown }[] = [];

    /** A quiet 220 Hz tone, 16-bit mono 22.05 kHz WAV, as base64. */
    function tone(seconds: number) {
      const rate = 22050;
      const n = Math.round(seconds * rate);
      const out = new Uint8Array(44 + n * 2);
      const view = new DataView(out.buffer);
      const ascii = (at: number, s: string) =>
        [...s].forEach((c, i) => (out[at + i] = c.charCodeAt(0)));
      ascii(0, "RIFF");
      view.setUint32(4, 36 + n * 2, true);
      ascii(8, "WAVEfmt ");
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true);
      view.setUint16(22, 1, true);
      view.setUint32(24, rate, true);
      view.setUint32(28, rate * 2, true);
      view.setUint16(32, 2, true);
      view.setUint16(34, 16, true);
      ascii(36, "data");
      view.setUint32(40, n * 2, true);
      for (let i = 0; i < n; i++)
        view.setInt16(44 + i * 2, Math.sin((2 * Math.PI * 220 * i) / rate) * 6000, true);
      let text = "";
      for (let i = 0; i < out.length; i += 0x8000)
        text += String.fromCharCode(...out.subarray(i, i + 0x8000));
      return btoa(text);
    }

    // connect-src does not allow blob:, so the test reads a video's bytes from the Blob itself.
    const blobs = new Map<string, Blob>();
    const createObjectURL = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob: Blob | MediaSource) => {
      const url = createObjectURL(blob);
      if (blob instanceof Blob) blobs.set(url, blob);
      return url;
    };

    Object.assign(window, {
      visualsBlobs: blobs,
      visualsQueue: queue,
      visualsCalls: calls,
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: "visuals" } },
        transformCallback(callback: Callback) {
          const id = nextId++;
          callbacks.set(id, callback);
          return id;
        },
        unregisterCallback(id: number) {
          callbacks.delete(id);
        },
        async invoke(command: string, args: Record<string, unknown>) {
          calls.push({
            command,
            args:
              command === "run_cli"
                ? { program: (args.invocation as { program: string }).program }
                : args,
          });
          if (command === "prepare_dirs")
            return {
              profileDir: `C:/data/profiles/${args.provider}`,
              workDir: `C:/data/work/${calls.length}`,
            };
          if (command === "run_cli") {
            const transcript = queue.cli.shift();
            if (!transcript) throw "no recorded transcript left";
            const channel = callbacks.get((args.onEvent as { id: number }).id)!;
            let index = 0;
            const send = (message: unknown) => channel({ index: index++, message });
            for (let i = 0; i < transcript.stdout.length; i += 97)
              send({ type: "stdout", chunk: transcript.stdout.slice(i, i + 97) });
            if (transcript.stderr) send({ type: "stderr", chunk: transcript.stderr });
            send({ type: "exit", code: transcript.exitCode });
            return null;
          }
          if (command === "synthesize_speech") {
            const lengths = queue.voice.shift();
            const lines = args.lines as string[];
            if (!lengths || lengths.length !== lines.length)
              throw "the voice fixture doesn't match the script";
            return lengths.map(tone);
          }
          if (command === "take_generated_image") {
            if (!queue.picture) throw "Codex saved no picture for this request";
            return { ...queue.picture, mediaType: "image/png" };
          }
          throw `unexpected command ${command}`;
        },
      },
    });
  });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => {
    // Excalidraw builds a FontFace for each of its bundled fonts on first use, pointing at esm.sh. The
    // CSP blocks them, which is what we want: diagrams use the system font (scene.ts). Any other CSP
    // report or console error fails the test.
    if (
      /^Loading the font 'https:\/\/esm\.sh\/@excalidraw\/excalidraw@[\d.]+\/dist\/prod\/fonts\/.*font-src 'self'/s.test(
        m.text(),
      )
    )
      return;
    if (m.type() === "error" || /Content Security Policy/i.test(m.text())) errors.push(m.text());
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(desktop + "/visuals.html");
  await expect(page.getByRole("heading", { name: "Visuals", level: 1 })).toBeVisible();
  return errors;
}

const enqueue = (page: Page, queue: Partial<Queue>) =>
  page.evaluate((queue) => {
    const target = Reflect.get(window, "visualsQueue") as Queue;
    target.cli.push(...(queue.cli ?? []));
    target.voice.push(...(queue.voice ?? []));
    if (queue.picture !== undefined) target.picture = queue.picture;
  }, queue);

const calls = (page: Page, command: string) =>
  page.evaluate(
    (command) =>
      (Reflect.get(window, "visualsCalls") as { command: string; args: unknown }[])
        .filter((c) => c.command === command)
        .map((c) => c.args),
    command,
  );

async function ask(
  page: Page,
  request: string,
  button: "Make a diagram" | "Make a video" | "Make a picture",
) {
  await page.getByLabel("What should it show?").fill(request);
  await page.getByRole("button", { name: button }).click();
}

const shownTitle = (page: Page) => page.locator("figure.visual h2");

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  expect(
    results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`),
  ).toEqual([]);
}

type Box = { type: string; start: number; end: number };
function boxes(bytes: Buffer, start: number, end: number): Box[] {
  const out: Box[] = [];
  for (let at = start; at + 8 <= end;) {
    let size = bytes.readUInt32BE(at);
    const type = bytes.toString("latin1", at + 4, at + 8);
    let header = 8;
    if (size === 1) {
      size = Number(bytes.readBigUInt64BE(at + 8));
      header = 16;
    }
    if (size === 0) size = end - at;
    out.push({ type, start: at + header, end: at + size });
    at += size;
  }
  return out;
}
const child = (bytes: Buffer, box: Box, type: string) =>
  boxes(bytes, box.start, box.end).find((b) => b.type === type);

/** Duration, and each track's handler and codec, read from the file's own boxes. */
function probeMp4(bytes: Buffer) {
  const top = boxes(bytes, 0, bytes.length);
  const moov = top.find((b) => b.type === "moov")!;
  const mvhd = child(bytes, moov, "mvhd")!;
  const v1 = bytes[mvhd.start] === 1;
  const timescale = bytes.readUInt32BE(mvhd.start + (v1 ? 20 : 12));
  const duration = v1
    ? Number(bytes.readBigUInt64BE(mvhd.start + 24))
    : bytes.readUInt32BE(mvhd.start + 16);
  const tracks = boxes(bytes, moov.start, moov.end)
    .filter((b) => b.type === "trak")
    .map((trak) => {
      const mdia = child(bytes, trak, "mdia")!;
      const handler = bytes.toString(
        "latin1",
        child(bytes, mdia, "hdlr")!.start + 8,
        child(bytes, mdia, "hdlr")!.start + 12,
      );
      const stbl = child(bytes, child(bytes, mdia, "minf")!, "stbl")!;
      const stsd = child(bytes, stbl, "stsd")!;
      const codec = bytes.toString("latin1", stsd.start + 12, stsd.start + 16);
      const stsz = child(bytes, stbl, "stsz");
      const samples = stsz ? bytes.readUInt32BE(stsz.start + 8) : 0;
      return { handler, codec, samples };
    });
  return {
    brand: bytes.toString("latin1", top[0]!.start, top[0]!.start + 4),
    seconds: duration / timescale,
    tracks,
  };
}

test.describe.configure({ mode: "serial" });

test("diagrams: the 20 recorded skeleton replies from each model render 20/20", async ({
  page,
}, info) => {
  test.setTimeout(300_000);
  const errors = await openVisuals(page);
  const prompts = json<{ id: string; prompt: string }[]>("spikes/diagrams/prompts.json");
  const report: Record<string, { rendered: number; of: number; shapes: number[] }> = {};
  for (const model of ["claude", "codex"]) {
    const row = { rendered: 0, of: prompts.length, shapes: [] as number[] };
    report[model] = row;
    for (const { id, prompt } of prompts) {
      const reply = read(`spikes/diagrams/outputs/${model}/skeleton/${id}.txt`);
      await enqueue(page, { cli: [codexAnswer(reply)] });
      const request = `${model} ${id}: ${prompt}`;
      await ask(page, request, "Make a diagram");
      await expect(shownTitle(page)).toHaveText(
        request.length <= 120 ? request : `${request.slice(0, 119).trimEnd()}…`,
      );
      const svg = page.locator(".diagram-svg svg");
      await expect(svg).toBeVisible();
      const drawn = await svg.evaluate((el) => ({
        shapes: el.querySelectorAll("path, rect, ellipse, polygon, line, polyline").length,
        texts: el.querySelectorAll("text").length,
        fonts: [
          ...new Set(
            [...el.querySelectorAll("text")].map((t) => t.getAttribute("font-family") ?? ""),
          ),
        ],
        nan: /\bNaN\b/.test(el.outerHTML),
        images: el.querySelectorAll("image").length,
      }));
      expect(drawn.nan, `${model}/${id}`).toBe(false);
      expect(drawn.images, `${model}/${id}`).toBe(0);
      expect(drawn.shapes, `${model}/${id}`).toBeGreaterThanOrEqual(3);
      expect(drawn.texts, `${model}/${id}`).toBeGreaterThan(0);
      // System font only: nothing to download, so it renders offline under font-src 'self'.
      for (const font of drawn.fonts) expect(font, `${model}/${id}`).toMatch(/^Helvetica/);
      row.rendered++;
      row.shapes.push(drawn.shapes);
    }
  }
  await info.attach("diagram-acceptance.json", {
    body: JSON.stringify(report, null, 2),
    contentType: "application/json",
  });
  console.log(
    "diagram acceptance",
    JSON.stringify(
      Object.fromEntries(Object.entries(report).map(([m, r]) => [m, `${r.rendered}/${r.of}`])),
    ),
  );
  expect(report.claude!.rendered).toBe(20);
  expect(report.codex!.rendered).toBe(20);
  expect(await calls(page, "run_cli")).toHaveLength(40);
  await page.screenshot({ path: info.outputPath("diagram.png") });
  expect(errors).toEqual([]);
});

test("diagrams: an unreadable skeleton falls back to Mermaid, drawn in the page", async ({
  page,
}) => {
  const errors = await openVisuals(page);
  await enqueue(page, {
    cli: [
      codexAnswer("Sorry, I can only describe it."),
      codexAnswer(read("spikes/diagrams/outputs/codex/mermaid/p03.txt")),
    ],
  });
  await ask(page, "A flowchart for balancing a chemical equation", "Make a diagram");
  await expect(page.locator(".diagram-svg svg")).toBeVisible();
  expect(await calls(page, "run_cli")).toHaveLength(2);
  await expect(page.getByRole("status")).toHaveText("");
  expect(errors).toEqual([]);
});

test("videos: the 5 spike scripts render to MP4 within the 45 s ceiling", async ({
  page,
}, info) => {
  test.setTimeout(900_000);
  const errors = await openVisuals(page);
  const voice = json<{ secondsPerScene: Record<string, number[]> }>(
    "packages/visuals/fixtures/video/voice.json",
  ).secondsPerScene;
  const results: Record<
    string,
    ReturnType<typeof probeMp4> & { renderSeconds: number; shortened: boolean }
  > = {};
  for (const id of ["photosynthesis", "mitosis", "newton2", "ww1", "binary-search"]) {
    const shortened = id === "mitosis";
    await enqueue(page, {
      cli: [
        codexAnswer(read(`spikes/video/outputs/h/${id}.txt`)),
        ...(shortened
          ? [json<Transcript>("packages/visuals/fixtures/codex/video-shorten.json")]
          : []),
      ],
      voice: [voice[id]!, ...(shortened ? [voice["mitosis-short"]!] : [])],
    });
    const started = Date.now();
    await ask(page, `Video: ${id}`, "Make a video");
    await expect(shownTitle(page)).toHaveText(`Video: ${id}`, { timeout: 180_000 });
    const renderSeconds = (Date.now() - started) / 1000;
    const video = page.locator("figure.video video");
    await expect(video).toHaveAttribute("src", /^blob:/);
    const bytes = Buffer.from(
      await video.evaluate(async (el: HTMLVideoElement) => {
        const blob = (Reflect.get(window, "visualsBlobs") as Map<string, Blob>).get(el.src)!;
        return Array.from(new Uint8Array(await blob.arrayBuffer()));
      }),
    );
    const probe = probeMp4(bytes);
    results[id] = { ...probe, renderSeconds, shortened };
    expect(probe.seconds, id).toBeLessThanOrEqual(45);
    expect(probe.seconds, id).toBeGreaterThan(20);
    expect(probe.tracks.map((t) => t.handler).sort(), id).toEqual(["soun", "vide"]);
    const frames = probe.tracks.find((t) => t.handler === "vide")!.samples;
    expect(frames, id).toBe(Math.round(probe.seconds * 30));
    await expect(page.locator("figure.video track[kind=captions]")).toHaveCount(1);
  }
  expect(await calls(page, "run_cli")).toHaveLength(6);
  await info.attach("video-acceptance.json", {
    body: JSON.stringify(results, null, 2),
    contentType: "application/json",
  });
  console.log("video acceptance", JSON.stringify(results));
  expect(errors).toEqual([]);
});

test("pictures: offered to Codex users only, and saved from the recorded run", async ({ page }) => {
  const errors = await openVisuals(page);
  const provider = page.getByLabel("Your AI");
  await page.getByLabel("What should it show?").fill("A plant cell");
  for (const id of ["claude", "grok"]) {
    await provider.selectOption(id);
    await expect(page.getByRole("button", { name: "Make a picture" })).toHaveCount(0);
    await expect(page.getByText("Pictures need a ChatGPT sign-in.")).toBeVisible();
  }
  await provider.selectOption("codex");
  const png = readFileSync(new URL("spikes/art/codex-plant-cell.png", repo));
  await enqueue(page, {
    cli: [json<Transcript>("packages/visuals/fixtures/codex/art.json")],
    picture: { base64: png.toString("base64"), width: 1536, height: 1024 },
  });
  await ask(page, "A labeled plant cell for high school biology", "Make a picture");
  const image = page.getByRole("img", {
    name: "Picture: A labeled plant cell for high school biology",
  });
  await expect(image).toBeVisible();
  expect(await image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1536);
  expect(await calls(page, "take_generated_image")).toEqual([
    { threadId: "01a2abb7-6bdf-7982-a0dd-3d444c102e83" },
  ]);
  expect(errors).toEqual([]);
});

test("each artifact kind opens with 0 axe violations, and a failure reads plainly", async ({
  page,
}, info) => {
  test.setTimeout(240_000);
  const errors = await openVisuals(page);
  await expectNoAxeViolations(page);

  const voice = json<{ secondsPerScene: Record<string, number[]> }>(
    "packages/visuals/fixtures/video/voice.json",
  ).secondsPerScene;
  const png = readFileSync(new URL("spikes/art/codex-plant-cell.png", repo));
  await enqueue(page, {
    cli: [
      codexAnswer(read("spikes/diagrams/outputs/codex/skeleton/p02.txt")),
      codexAnswer(read("spikes/video/outputs/h/newton2.txt")),
      json<Transcript>("packages/visuals/fixtures/codex/art.json"),
      json<Transcript>("packages/ai/fixtures/codex/not-signed-in.json"),
    ],
    voice: [voice.newton2!],
    picture: { base64: png.toString("base64"), width: 1536, height: 1024 },
  });
  await ask(page, "The Krebs cycle", "Make a diagram");
  await expect(page.locator(".diagram-svg svg")).toBeVisible();
  await ask(page, "Newton's second law", "Make a video");
  await expect(page.locator("figure.video video")).toBeVisible({ timeout: 180_000 });
  await ask(page, "A plant cell", "Make a picture");
  await expect(page.locator("figure.picture img")).toBeVisible();

  const nav = page.getByRole("navigation", { name: "Your visuals" });
  for (const [name, selector] of [
    ["Diagram The Krebs cycle", "figure.diagram"],
    ["Video Newton's second law", "figure.video"],
    ["Picture Picture: A plant cell", "figure.picture"],
  ] as const) {
    await nav.getByRole("button", { name }).click();
    await expect(page.locator(selector)).toBeVisible();
    if (selector === "figure.diagram") {
      await page.getByRole("button", { name: "Zoom in" }).click();
      await page.getByText("Text in this diagram").click();
    }
    if (selector === "figure.video") await page.getByText("What the narrator says").click();
    await expectNoAxeViolations(page);
    await page.screenshot({ path: info.outputPath(`${selector.split(".")[1]}.png`) });
  }

  await ask(page, "Photosynthesis", "Make a diagram");
  await expect(page.getByRole("alert")).toHaveText(
    "You're signed out of ChatGPT (Codex). Sign in again, then try once more.",
  );
  await expectNoAxeViolations(page);
  expect(errors).toEqual([]);
});
