/**
 * The study workspace (layout A) in the production desktop bundle.
 *
 * Only Tauri's native transport is fake. The workspace files live in memory, mirrored to
 * sessionStorage so they survive a reload, and `run_cli` replays a recorded CLI transcript from
 * packages/ai/fixtures through the real `tauriSpawn`, `ask()` and Claude adapter. No CLI runs.
 *
 * The acceptance test counts every student action the way spikes/layouts/layouts.spec.ts does,
 * so the numbers compare with the layout spike (3 clicks and 6 steps for its four tasks).
 */
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";

const desktop = "http://127.0.0.1:18308";
const fixture = (name: string) =>
  JSON.parse(
    readFileSync(new URL(`../packages/ai/fixtures/${name}.json`, import.meta.url), "utf8"),
  ) as {
    stdout: string;
    stderr: string;
    exitCode: number | null;
  };
const upload = (name: string, type: string) => ({
  name,
  type,
  base64: readFileSync(new URL(`./fixtures/${name}`, import.meta.url)).toString("base64"),
});
const pdf = upload("mitochondria.pdf", "application/pdf");
const png = upload("mitochondrion.png", "image/png");

type Recording = ReturnType<typeof fixture>;
type Options = {
  recording?: Recording;
  /** Pause the replay before the transcript's final `result` line until `releaseAnswer()`. */
  hold?: boolean;
  installed?: string[];
};

declare global {
  interface Window {
    releaseAnswer(): void;
    workspaceCalls: { command: string; args: unknown }[];
  }
}

async function openWorkspace(page: Page, options: Options = {}) {
  await page.addInitScript(
    ({ recording, hold, installed }) => {
      type Callback = (message: unknown) => void;
      const KEY = "fake-workspace-files";
      const files: Record<string, string> = JSON.parse(sessionStorage.getItem(KEY) ?? "{}");
      const persist = () => sessionStorage.setItem(KEY, JSON.stringify(files));
      const toBase64 = (bytes: Uint8Array) => {
        let text = "";
        for (const b of bytes) text += String.fromCharCode(b);
        return btoa(text);
      };
      const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
      const callbacks = new Map<number, Callback>();
      let nextCallback = 1;
      let release = () => {};
      const released = new Promise<void>((resolve) => (release = resolve));
      const calls: { command: string; args: unknown }[] = [];

      async function replay(channel: { id: number }) {
        const send = (index: number, message: unknown) =>
          callbacks.get(channel.id)?.({ index, message });
        let index = 0;
        for (const line of recording.stdout.split(/(?<=\n)/)) {
          if (hold && line.includes('"type":"result"')) await released;
          await new Promise((resolve) => setTimeout(resolve, 20));
          send(index++, { type: "stdout", chunk: line });
        }
        if (recording.stderr) send(index++, { type: "stderr", chunk: recording.stderr });
        send(index++, { type: "exit", code: recording.exitCode });
        callbacks.get(channel.id)?.({ index, end: true });
      }

      Object.assign(window, {
        workspaceCalls: calls,
        releaseAnswer: () => release(),
        __TAURI_INTERNALS__: {
          metadata: { currentWindow: { label: "workspace" } },
          transformCallback(callback: Callback) {
            callbacks.set(nextCallback, callback);
            return nextCallback++;
          },
          unregisterCallback(id: number) {
            callbacks.delete(id);
          },
          async invoke(
            command: string,
            args: Record<string, unknown>,
            options?: { headers: Record<string, string> },
          ) {
            calls.push({
              command,
              args: command === "workspace_write_bytes" ? options?.headers : args,
            });
            const path = args.path as string;
            switch (command) {
              case "workspace_read_text":
                return path in files ? new TextDecoder().decode(fromBase64(files[path]!)) : null;
              case "workspace_write_text":
                files[path] = toBase64(new TextEncoder().encode(args.text as string));
                return persist();
              case "workspace_read_bytes":
                if (!(path in files)) throw "not_found";
                return fromBase64(files[path]!).buffer;
              case "workspace_write_bytes":
                files[options!.headers.path!] = toBase64(args as unknown as Uint8Array);
                return persist();
              case "workspace_list": {
                const prefix = `${path}/`;
                const names = Object.keys(files)
                  .filter((key) => key.startsWith(prefix))
                  .map((key) => key.slice(prefix.length).split("/")[0]!);
                return [...new Set(names)];
              }
              case "workspace_remove_tree":
                for (const key of Object.keys(files))
                  if (key === path || key.startsWith(`${path}/`)) delete files[key];
                return persist();
              case "detect_clis":
                return (args.checks as { provider: string }[]).map(({ provider }) => ({
                  provider,
                  state: installed.includes(provider) ? "installed" : "missing",
                  path: null,
                  output: "",
                  detail: null,
                  elapsedMs: 1,
                }));
              case "prepare_dirs":
                return { profileDir: "C:/sb/profiles/claude", workDir: "C:/sb/work/1" };
              case "run_cli":
                return replay(args.onEvent as { id: number });
              case "open_setup":
              case "cancel_cli":
                return null;
            }
            throw new Error(`unexpected command ${command}`);
          },
        },
      });
    },
    {
      recording: options.recording ?? fixture("claude/pdf"),
      hold: options.hold ?? false,
      installed: options.installed ?? ["claude"],
    },
  );
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(desktop + "/workspace.html");
  await expect(page.getByRole("heading", { level: 1, name: "Screen Buddy" })).toBeVisible();
}

type Counts = { clicks: number; steps: number };

/** Every student action goes through here, so the counts are measured, not tallied by hand. */
function meter() {
  const tasks: Record<string, Counts> = {};
  let current = "";
  const bump = (click: boolean) => {
    const c = (tasks[current] ??= { clicks: 0, steps: 0 });
    c.steps += 1;
    if (click) c.clicks += 1;
  };
  return {
    tasks,
    task: (name: string) => ((current = name), (tasks[name] ??= { clicks: 0, steps: 0 })),
    click: async (l: Locator) => (bump(true), l.click()),
    fill: async (l: Locator, text: string) => (bump(false), l.fill(text)),
    /** One drag-and-drop gesture: dragenter, dragover, drop with a real DataTransfer holding Files. */
    drop: async (l: Locator, list: { name: string; type: string; base64: string }[]) => {
      bump(false);
      await l.evaluate((el, list) => {
        const dt = new DataTransfer();
        for (const f of list)
          dt.items.add(
            new File([Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0))], f.name, {
              type: f.type,
            }),
          );
        for (const type of ["dragenter", "dragover", "drop"])
          el.dispatchEvent(
            new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }),
          );
      }, list);
    },
  };
}

async function fullyInView(page: Page, l: Locator) {
  const box = (await l.boundingBox())!;
  const log = (await page.getByRole("log", { name: "Chat" }).boundingBox())!;
  const view = page.viewportSize()!;
  return (
    box.y >= Math.max(0, log.y) &&
    box.y + box.height <= Math.min(view.height, log.y + log.height) &&
    box.x + box.width <= view.width
  );
}

async function noAxeViolations(page: Page) {
  const audit = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(
    audit.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`),
  ).toEqual([]);
}

/** The saved topic.json documents, decoded. */
const topicJsons = async (page: Page) => {
  const saved = await page.evaluate(() => sessionStorage.getItem("fake-workspace-files") ?? "{}");
  const files = JSON.parse(saved) as Record<string, string>;
  return Object.keys(files)
    .filter((k) => k.endsWith("/topic.json"))
    .map((k) => Buffer.from(files[k]!, "base64").toString("utf8"));
};
const topicJson = async (page: Page) => (await topicJsons(page))[0]!;

test("acceptance: create a topic, drop a PDF and a photo, ask, and find it all after a reload", async ({
  page,
}) => {
  await openWorkspace(page, { hold: true });
  const me = meter();
  const status = page.getByRole("status");

  me.task("1 Create topic");
  await me.fill(page.getByLabel("New topic"), "Cell biology");
  await me.click(page.getByRole("button", { name: "Create topic" }));
  await expect(page.getByRole("heading", { level: 2, name: "Cell biology" })).toBeVisible();

  me.task("2 Drop files");
  await me.drop(page.getByRole("group", { name: "Add files" }), [pdf, png]);
  const sources = page.getByRole("list", { name: "Sources" }).getByRole("listitem");
  await expect(status).toHaveText("Added 2 files.");
  await expect(sources).toHaveCount(2);
  await expect(sources.nth(0)).toContainText("mitochondria.pdfPDF, 1 page");
  await expect(sources.nth(1)).toContainText("mitochondrion.pngPhoto, 480 by 300");
  await expect(sources.nth(1).getByRole("img")).toHaveCount(0); // decorative: alt=""
  await expect(sources.nth(1).locator("img")).toHaveJSProperty("naturalWidth", 480);

  me.task("3 Ask question");
  await me.fill(page.getByLabel("Your question"), "What do mitochondria make?");
  await me.click(page.getByRole("button", { name: "Ask", exact: true }));
  const answer = page.getByTestId("assistant-message");
  // The answer text has arrived but the transcript's last line is held back: it is streaming.
  await expect(answer).toHaveAttribute("data-status", "streaming");
  await expect(answer).toContainText("Mitochondria produce ATP");
  await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
  await page.evaluate(() => window.releaseAnswer());
  await expect(answer).toHaveAttribute("data-status", "complete");
  await expect(answer.locator("strong")).toHaveText("ATP (adenosine triphosphate)");
  await expect(status).toHaveText("Your answer is ready.");
  const answerInView = await fullyInView(page, answer);
  expect(answerInView, "the whole answer fits in the chat at 1280x800").toBe(true);

  // Both files went to the AI with the question.
  const run = (await page.evaluate(() => window.workspaceCalls)).find(
    (c) => c.command === "run_cli",
  )!;
  const stdin = (run.args as { invocation: { stdin: string } }).invocation.stdin;
  expect(stdin).toContain('"media_type":"application/pdf"');
  expect(stdin).toContain('"media_type":"image/png"');
  expect(stdin).toContain("What do mitochondria make?");

  await noAxeViolations(page);
  await page.screenshot({ path: test.info().outputPath("workspace-after-answer.png") });

  await page.reload();
  await expect(page.getByRole("heading", { level: 2, name: "Cell biology" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Cell biology/ })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(sources).toHaveCount(2);
  await expect(page.getByTestId("user-message")).toHaveText("YouWhat do mitochondria make?");
  await expect(answer).toHaveAttribute("data-status", "complete");
  await expect(answer).toContainText("Mitochondria produce ATP (adenosine triphosphate)");

  const total = Object.values(me.tasks).reduce(
    (a, c) => ({ clicks: a.clicks + c.clicks, steps: a.steps + c.steps }),
    { clicks: 0, steps: 0 },
  );
  test.info().annotations.push({
    type: "counts",
    description: JSON.stringify({ tasks: me.tasks, total, answerInView }),
  });
  console.log(`clicks and steps: ${JSON.stringify(me.tasks)} total ${JSON.stringify(total)}`);
  // The layout spike's sidebar took 1/2, 0/1 and 1/2 for these three tasks.
  expect(me.tasks).toEqual({
    "1 Create topic": { clicks: 1, steps: 2 },
    "2 Drop files": { clicks: 0, steps: 1 },
    "3 Ask question": { clicks: 1, steps: 2 },
  });
});

test("an answer cut off by a reload keeps what arrived and says it was cut off", async ({
  page,
}) => {
  await openWorkspace(page, { hold: true });
  await page.getByLabel("New topic").fill("Cell biology");
  await page.getByLabel("New topic").press("Enter");
  await page.getByLabel("Your question").fill("What do mitochondria make?");
  await page.getByLabel("Your question").press("Enter");
  const answer = page.getByTestId("assistant-message");
  await expect(answer).toContainText("Mitochondria produce ATP");
  // Saved while streaming, before the answer finished.
  await expect.poll(() => topicJson(page)).toContain('"status": "streaming"');
  await expect.poll(() => topicJson(page)).toContain("Mitochondria produce");

  await page.reload();
  await expect(answer).toHaveAttribute("data-status", "error");
  await expect(answer).toContainText("Mitochondria produce ATP");
  await expect(answer).toContainText("This answer was cut off when Screen Buddy closed.");
  await expect(page.getByRole("button", { name: "Ask", exact: true })).toBeVisible();
  expect(await topicJson(page)).not.toContain('"status": "streaming"');
});

test("Stop ends the running AI tool, so the next question does not wait for it", async ({
  page,
}) => {
  await openWorkspace(page, { hold: true });
  await page.getByLabel("New topic").fill("Cell biology");
  await page.getByLabel("New topic").press("Enter");
  await page.getByLabel("Your question").fill("What do mitochondria make?");
  await page.getByLabel("Your question").press("Enter");
  const answer = page.getByTestId("assistant-message");
  await expect(answer).toContainText("Mitochondria produce ATP");
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(answer).toHaveAttribute("data-status", "cancelled");

  const sent = async (command: string) =>
    (await page.evaluate(() => window.workspaceCalls))
      .filter((c) => c.command === command)
      .map((c) => (c.args as { runId: string }).runId);
  // The tool is still silent here: the answer's last line is held back.
  await expect.poll(() => sent("cancel_cli")).toEqual(await sent("run_cli"));
});

test("topics can be renamed, reordered by dragging or keys, and deleted, and the order holds while chatting", async ({
  page,
}) => {
  await openWorkspace(page, { hold: true });
  const titles = () =>
    page
      .getByRole("navigation", { name: "Your topics" })
      .locator(".ws-topic-title")
      .allTextContents();
  for (const name of ["Algebra", "Biology", "Chemistry"]) {
    await page.getByLabel("New topic").fill(name);
    await page.getByRole("button", { name: "Create topic" }).click();
    await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();
  }
  // New topics go first, newest first.
  expect(await titles()).toEqual(["Chemistry", "Biology", "Algebra"]);
  await expect(page.getByLabel("New topic")).toHaveValue("");

  // Rename the open topic.
  await page.getByRole("button", { name: "Rename" }).click();
  await page.getByLabel("Topic name").fill("Organic chemistry");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Organic chemistry" })).toBeVisible();
  await expect(page.getByRole("status")).toHaveText("Renamed the topic to Organic chemistry.");

  // Drag Algebra to the top.
  const row = (name: string) =>
    page
      .getByRole("navigation", { name: "Your topics" })
      .getByRole("listitem")
      .filter({ hasText: name });
  await row("Algebra").dragTo(row("Organic chemistry"));
  await expect.poll(titles).toEqual(["Algebra", "Organic chemistry", "Biology"]);
  // Alt+Down moves the focused topic, and focus stays on it.
  await page.getByRole("button", { name: /^Algebra/ }).focus();
  await page.keyboard.press("Alt+ArrowDown");
  await expect.poll(titles).toEqual(["Organic chemistry", "Algebra", "Biology"]);
  await expect(page.getByRole("button", { name: /^Algebra/ })).toBeFocused();
  // The buttons move the open topic.
  await page.getByRole("button", { name: /^Biology/ }).click();
  await page.getByRole("button", { name: "Move topic up" }).click();
  await expect.poll(titles).toEqual(["Organic chemistry", "Biology", "Algebra"]);

  // Chatting in a topic does not move it.
  await page.getByLabel("Your question").fill("What do mitochondria make?");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(page.getByTestId("assistant-message")).toHaveAttribute("data-status", "streaming");
  await page.evaluate(() => window.releaseAnswer());
  await expect(page.getByTestId("assistant-message")).toHaveAttribute("data-status", "complete");
  expect(await titles()).toEqual(["Organic chemistry", "Biology", "Algebra"]);

  await page.reload();
  await expect.poll(titles).toEqual(["Organic chemistry", "Biology", "Algebra"]);
  await expect(page.getByRole("heading", { level: 2, name: "Biology" })).toBeVisible();

  // Delete asks first, and "Keep it" is the safe default.
  await page.getByRole("button", { name: "Delete" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete “Biology”?" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Keep it" })).toBeFocused();
  await noAxeViolations(page);
  await dialog.getByRole("button", { name: "Keep it" }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Delete" }).click();
  await dialog.getByRole("button", { name: "Delete topic" }).click();
  await expect(page.getByRole("status")).toHaveText("Deleted Biology.");
  await expect.poll(titles).toEqual(["Organic chemistry", "Algebra"]);
  await expect(page.getByRole("heading", { level: 2, name: "Algebra" })).toBeVisible();
  const left = (await topicJsons(page)).map((t) => (JSON.parse(t) as { title: string }).title);
  expect(left.sort()).toEqual(["Algebra", "Organic chemistry"]);
});

test("files, text and limits are explained in plain words, and every artifact kind has a place", async ({
  page,
}) => {
  await openWorkspace(page, { recording: fixture("claude/not-signed-in") });
  await expect(page.getByRole("heading", { name: "Start with a topic" })).toBeVisible();
  await noAxeViolations(page);
  await page.getByLabel("New topic").fill("Earth science");
  await page.getByRole("button", { name: "Create topic" }).click();

  // Text that isn't a file, a file that isn't a study file, and an empty file.
  const zone = page.getByRole("group", { name: "Add files" });
  await expect(zone).toContainText("Files can be up to 50 MB.");
  const me = meter();
  await me.drop(zone, [
    { name: "virus.exe", type: "application/octet-stream", base64: btoa("MZ not a study file") },
    { name: "empty.png", type: "image/png", base64: "" },
  ]);
  await expect(page.getByRole("status")).toHaveText(
    `Screen Buddy can't open "virus.exe". Try a PDF, a photo (PNG, JPG or WebP) or a text file. "empty.png" is empty.`,
  );
  await page.getByRole("button", { name: "Paste text" }).click();
  await page
    .getByLabel("Text to add")
    .fill("The mantle is the thickest layer.\nIt is mostly solid rock.");
  await page.getByRole("button", { name: "Add text" }).click();
  await expect(page.getByRole("status")).toHaveText(
    'Added the text "The mantle is the thickest layer.".',
  );

  // "Choose files" works from the keyboard.
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Choose files" }).press("Enter");
  await (
    await chooser
  ).setFiles({
    name: "layers.png",
    mimeType: "image/png",
    buffer: Buffer.from(png.base64, "base64"),
  });
  const sources = page.getByRole("list", { name: "Sources" }).getByRole("listitem");
  await expect(sources).toHaveCount(2);

  // A CLI that isn't signed in: a plain sentence, never the CLI's own words.
  await page.getByLabel("Your question").fill("What are Earth's layers?");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  const answer = page.getByTestId("assistant-message");
  await expect(answer).toHaveAttribute("data-status", "error");
  await expect(answer).toContainText(
    'Claude needs you to sign in again. Use "Set up an AI" at the bottom left',
  );
  await expect(answer).not.toContainText("/login");
  await page.getByRole("button", { name: "Set up an AI" }).click();
  await expect
    .poll(async () => (await page.evaluate(() => window.workspaceCalls)).map((c) => c.command))
    .toContain("open_setup");

  // One artifact of every kind, written straight into the saved topic, gets a placeholder view.
  await page.evaluate(() => {
    const files = JSON.parse(sessionStorage.getItem("fake-workspace-files")!) as Record<
      string,
      string
    >;
    const key = Object.keys(files).find((k) => k.endsWith("/topic.json"))!;
    const topic = JSON.parse(
      new TextDecoder().decode(Uint8Array.from(atob(files[key]!), (c) => c.charCodeAt(0))),
    );
    const image = topic.sources.find((s: { kind: string }) => s.kind === "image");
    const at = new Date().toISOString();
    const base = (kind: string, title: string) => ({
      id: crypto.randomUUID(),
      kind,
      title,
      createdAt: at,
      updatedAt: at,
      sourceIds: [],
    });
    const file = (ext: string, mediaType: string) => ({
      path: `files/${"a".repeat(64)}.${ext}`,
      mediaType,
      bytes: 10,
      sha256: "a".repeat(64),
    });
    topic.artifacts.push(
      {
        ...base("diagram", "Layers of the Earth"),
        scene: { elements: [] },
        origin: { format: "mermaid", text: "graph TD" },
      },
      {
        ...base("video", "How plates move"),
        file: file("webm", "video/webm"),
        durationMs: 42_000,
        script: "Plates move.",
      },
      {
        ...base("art", "The core, drawn"),
        file: file("png", "image/png"),
        prompt: "Draw the core",
      },
      { ...base("notes", "My notes"), markdown: "Crust, mantle, core." },
      { ...base("flashcards", "Layer cards"), cards: [] },
      { ...base("annotations", "Marked-up photo"), sourceId: image.id, marks: [] },
    );
    let text = "";
    for (const b of new TextEncoder().encode(JSON.stringify(topic))) text += String.fromCharCode(b);
    files[key] = btoa(text);
    sessionStorage.setItem("fake-workspace-files", JSON.stringify(files));
  });
  await page.reload();
  const made = page.getByRole("region", { name: "Made for this topic" }).getByRole("listitem");
  await expect(made).toHaveText([
    /Layers of the EarthDiagram\./,
    /How plates moveVideo, 42 seconds\./,
    /The core, drawnPicture\./,
    /My notesNotes\./,
    /Layer cardsFlashcards, 0 cards\./,
    /Marked-up photo0 marks on “layers.png”\./,
  ]);
  await noAxeViolations(page);
});
