import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const desktop = "http://127.0.0.1:18308";
const panel = { width: 410, height: 600 };

type Window = "main" | "pill" | "overlay";
type State = {
  provider: "openai" | "anthropic" | null;
  savedKeys: string[];
  keysPersist: boolean;
  shortcut: boolean;
  pill: boolean;
  marks: boolean;
};
const display = {
  position: { x: -1920, y: 0 },
  size: { width: 1280, height: 800 },
  scale_factor: 1.5,
};

// Exercise the production desktop bundle in Chromium against a stand-in for the Rust commands.
// Window placement, real shortcuts and capture still need an OS-level smoke test.
async function openDesktop(
  page: Page,
  label: Window,
  { failCapture = false, ...initial }: Partial<State> & { failCapture?: boolean } = {},
) {
  await page.addInitScript(
    ({ label, failCapture, display, initial }) => {
      type Args = Record<string, unknown>;
      type Callback = (event: { payload: unknown }) => void;
      const callbacks: Callback[] = [];
      const calls: { command: string; args: unknown }[] = [];
      const state: State = {
        provider: null,
        savedKeys: [],
        keysPersist: true,
        shortcut: true,
        pill: true,
        marks: false,
        ...initial,
      };
      const change = (next: Partial<State>) => {
        Object.assign(state, next);
        window.dispatchEvent(new CustomEvent("desktop-changed", { detail: { ...state } }));
      };
      const commands: Record<string, (args: Args) => unknown> = {
        "plugin:event|listen": ({ event, handler }) => {
          window.addEventListener(event as string, (e) =>
            callbacks[handler as number]!({ payload: (e as CustomEvent).detail }),
          );
          return handler;
        },
        load_desktop: () => ({ ...state }),
        enable_shortcut: () => change({ shortcut: true }),
        show_annotations: () => change({ marks: true }),
        hide_annotations: () => change({ marks: false }),
        set_pill_visible: ({ visible }) => change({ pill: visible as boolean }),
        use_provider: ({ provider, apiKey }) => {
          const name = provider as State["provider"];
          const savedKeys = apiKey ? [...state.savedKeys, name!] : state.savedKeys;
          change({ provider: name, savedKeys });
        },
        forget_key: ({ provider }) =>
          change({
            savedKeys: state.savedKeys.filter((name) => name !== provider),
            provider: state.provider === provider ? null : state.provider,
          }),
        ask_provider: ({ provider }) => {
          const text = JSON.stringify({
            answer: "Look at the maximum.",
            annotations: [{ type: "pointer", x: 0.5, y: 0.4 }],
          });
          const body =
            provider === "anthropic"
              ? { content: [{ type: "text", text }], stop_reason: "end_turn" }
              : { output: [{ type: "message", content: [{ type: "output_text", text }] }] };
          return { status: 200, body: JSON.stringify(body) };
        },
        dictate: () =>
          new Promise((resolve) => {
            window.addEventListener("test-voice", (e) => resolve((e as CustomEvent).detail));
          }),
        stop_dictation: () => window.dispatchEvent(new CustomEvent("test-voice", { detail: "" })),
        capture_screen: () => {
          if (failCapture) throw "Could not capture this display";
          const canvas = document.createElement("canvas");
          canvas.width = 1280;
          canvas.height = 800;
          const ctx = canvas.getContext("2d")!;
          ctx.fillStyle = "#f5f2ff";
          ctx.fillRect(0, 0, 1280, 800);
          ctx.font = "60px sans-serif";
          ctx.fillStyle = "#252438";
          ctx.fillText("f(x) = x² − 4x + 3", 300, 375);
          return { dataUrl: canvas.toDataURL("image/jpeg"), width: 1280, height: 800, display };
        },
      };
      Object.assign(window, {
        desktopCalls: calls,
        __TAURI_INTERNALS__: {
          metadata: { currentWindow: { label } },
          transformCallback: (callback: Callback) => callbacks.push(callback) - 1,
          async invoke(command: string, args: Args = {}) {
            calls.push({ command, args });
            return commands[command]?.(args);
          },
        },
      });
    },
    { label, failCapture, display, initial },
  );
  const size = { main: { width: 1160, height: 740 }, pill: { width: 410, height: 62 } };
  await page.setViewportSize(label === "overlay" ? { width: 1366, height: 768 } : size[label]);
  await page.goto(`${desktop}/${label === "main" ? "" : label + ".html"}`);
  await expect.poll(() => calls(page, "plugin:event|listen")).not.toHaveLength(0);
  if (label !== "overlay") await expect.poll(() => calls(page, "load_desktop")).toHaveLength(1);
}

const calls = (page: Page, command: string) =>
  page.evaluate(
    (command) =>
      (Reflect.get(window, "desktopCalls") as { command: string; args: unknown }[])
        .filter((call) => call.command === command)
        .map((call) => call.args),
    command,
  );

const emit = (page: Page, name: string, detail?: unknown) =>
  page.evaluate(
    ({ name, detail }) => {
      window.dispatchEvent(new CustomEvent(name, { detail }));
    },
    { name, detail },
  );

async function captureInPill(page: Page) {
  await page.getByRole("button", { name: "Capture", exact: true }).click();
  await page.setViewportSize(panel);
  await expect(page.getByAltText("Captured screen")).toBeVisible();
}

async function expectAccessible(page: Page) {
  const audit = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(audit.violations.map((v) => v.id)).toEqual([]);
}

test("the Buddy window teaches every lesson from its own files", async ({ page }, info) => {
  const elsewhere: string[] = [];
  page.on("request", (request) => {
    if (!/^(data|blob):/.test(request.url()) && new URL(request.url()).origin !== desktop)
      elsewhere.push(request.url());
  });
  await openDesktop(page, "main");
  await expect(page.getByText("captures your screen")).toBeVisible();
  await page.screenshot({ path: info.outputPath("buddy-window.png") });
  await expectAccessible(page);
  for (const subject of ["Math", "Code", "Apps", "Science"]) {
    await page.getByRole("button", { name: subject, exact: true }).click();
    const picture = page.locator(".picture img");
    await picture.evaluate((image: HTMLImageElement) => image.decode());
    await expect(page.locator(".sb-ink")).toBeVisible();
  }
  await page.getByRole("button", { name: "Why is the outer core liquid?" }).click();
  await expect(page.getByText(/magnetic field/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Read aloud" })).toBeVisible();
  // A lesson is not on the student's screen, so there is nothing to draw over.
  await expect(page.getByRole("button", { name: "Show on screen" })).toHaveCount(0);
  await page.getByRole("button", { name: "View in 3D" }).click();
  await expect(page.getByRole("dialog").locator("canvas")).toBeVisible();
  // Everything in the window stays reachable at the smallest size.
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 640, height: 560 });
  const send = page.getByRole("button", { name: "Send question" });
  await send.scrollIntoViewIfNeeded();
  await expect(send).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("buddy-window-small.png") });
  expect(elsewhere).toEqual([]);
});

test("the Buddy window captures a screen and draws the marks back over the same display", async ({
  page,
}) => {
  await openDesktop(page, "main");
  await page.getByRole("button", { name: "Capture screen" }).click();
  await expect(page.getByAltText("Screen capture")).toBeVisible();
  await page.getByRole("button", { name: "Mark the center" }).click();
  await page.getByRole("button", { name: "Show on screen" }).click();
  expect(await calls(page, "show_annotations")).toEqual([
    {
      annotations: [
        expect.objectContaining({ type: "box" }),
        { type: "pointer", x: 0.5, y: 0.5 },
        expect.objectContaining({ type: "card" }),
      ],
      display,
    },
  ]);
});

test("the Buddy window continues with what the pill was working on", async ({ page }) => {
  await openDesktop(page, "main");
  const image = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 400;
    canvas.getContext("2d")!.fillRect(0, 0, 640, 400);
    return canvas.toDataURL("image/jpeg");
  });
  await emit(page, "open-main", {
    screenshot: { url: image, width: 640, height: 400, display },
    reply: {
      question: "Mark this spot",
      explanation: { answer: "Look here.", annotations: [{ type: "pointer", x: 0.2, y: 0.3 }] },
      mode: "demo",
    },
  });
  await expect(page.getByAltText("Screen capture")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Mark this spot" })).toBeVisible();
  await expect(page.locator(".sb-cursor")).toBeVisible();
  await expect(page.getByRole("button", { name: "Show on screen" })).toBeVisible();
});

test("a dictated question comes from Windows and stays editable", async ({ page }) => {
  await openDesktop(page, "main");
  const mic = page.getByRole("button", { name: "Ask by voice" });
  const draft = page.getByLabel("Your question");
  await mic.click();
  await expect(page.getByRole("button", { name: "Stop listening" })).toBeVisible();
  await emit(page, "test-voice", " Why is the outer core liquid? ");
  await expect(draft).toHaveValue("Why is the outer core liquid?");
  await expect(draft).toBeFocused();
  await mic.click();
  await page.getByRole("button", { name: "Math", exact: true }).click();
  await expect.poll(() => calls(page, "stop_dictation")).toHaveLength(1);
  await expect(draft).toHaveValue("");
});

test("a key goes to the native store once and can be forgotten", async ({ page }, info) => {
  await openDesktop(page, "main");
  await page.getByRole("button", { name: /Buddy settings/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Anthropic", exact: true }).click();
  await expect(dialog.getByText(/Windows Credential Manager/)).toBeVisible();
  await dialog.getByRole("button", { name: "Use Anthropic" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Enter a key");
  await dialog.getByLabel("Anthropic API key").fill("bad key");
  await dialog.getByRole("button", { name: "Use Anthropic" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Check your API key");
  expect(await calls(page, "use_provider")).toHaveLength(0);
  await dialog.getByLabel("Anthropic API key").fill("test-key-1234");
  await page.screenshot({ path: info.outputPath("desktop-settings.png") });
  await dialog.getByRole("button", { name: "Use Anthropic" }).click();
  await expect(dialog).toHaveCount(0);
  expect(await calls(page, "use_provider")).toEqual([
    { provider: "anthropic", apiKey: "test-key-1234" },
  ]);
  await expect(page.getByText(/Sending shares one image with Anthropic/)).toBeVisible();
  expect(await page.evaluate(() => localStorage.length)).toBe(0);

  await page.getByRole("button", { name: /Buddy settings/ }).click();
  await expect(dialog.getByLabel("Anthropic API key")).toHaveValue("");
  await expectAccessible(page);
  await dialog.getByRole("button", { name: "Forget saved key" }).click();
  await expect(dialog.getByRole("status")).toContainText("back in demo mode");
  expect(await calls(page, "forget_key")).toEqual([{ provider: "anthropic" }]);
  await expect(page.getByRole("button", { name: "Buddy settings, Demo mode" })).toHaveCount(1);
});

test("the shortcut captures once, previews before asking, and clears marks", async ({
  page,
}, info) => {
  await openDesktop(page, "pill");
  for (const name of ["Capture", "Ask", "Buddy settings", "Open Buddy window"])
    await expect(page.getByRole("button", { name, exact: true })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("pill.png") });
  await page.evaluate(() => {
    window.dispatchEvent(new Event("capture-requested"));
    window.dispatchEvent(new Event("capture-requested"));
  });
  await expect.poll(() => calls(page, "set_panel_open")).toEqual([{ open: true }]);
  await page.setViewportSize(panel);
  await expect(page.getByAltText("Captured screen")).toBeVisible();
  await expect(page.getByLabel("Your question")).toBeFocused();
  expect(await calls(page, "capture_screen")).toHaveLength(1);
  expect(await calls(page, "show_annotations")).toHaveLength(0);
  await page.screenshot({ path: info.outputPath("before-sending.png") });
  await page.getByRole("button", { name: /Mark a spot/ }).click({ position: { x: 50, y: 100 } });
  await page.getByRole("button", { name: "Mark this spot" }).click();
  await expect(page.getByRole("button", { name: "Hide marks" })).toBeVisible();
  const read = (await page.getByRole("button", { name: "Read aloud" }).boundingBox())!;
  const composer = (await page.locator(".ask").boundingBox())!;
  expect(read.y + read.height).toBeLessThanOrEqual(composer.y);
  expect(await calls(page, "show_annotations")).toEqual([
    {
      annotations: [
        expect.objectContaining({ type: "box" }),
        expect.objectContaining({ type: "pointer", x: expect.closeTo(50 / 278.4, 2) }),
        expect.objectContaining({ type: "card" }),
      ],
      display,
    },
  ]);
  await page.screenshot({ path: info.outputPath("desktop-reply.png") });
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.setViewportSize({ width: 410, height: 62 });
  for (const name of ["Hide marks", "Clear", "Ask", "Quit Screen Buddy"])
    await expect(page.getByRole("button", { name, exact: true })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("pill-with-marks.png") });
  await page.getByRole("button", { name: "Hide marks" }).click();
  await expect(page.getByRole("button", { name: "Retake" })).toBeVisible();
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await page.setViewportSize(panel);
  await page.getByRole("button", { name: "Show marks" }).click();
  await expect.poll(() => calls(page, "show_annotations")).toHaveLength(2);
  // Esc is handled natively while the marks are up. The panel follows along.
  await emit(page, "desktop-changed", {
    provider: null,
    savedKeys: [],
    keysPersist: true,
    shortcut: true,
    pill: true,
    marks: false,
  });
  await expect(page.getByRole("button", { name: "Show marks" })).toBeVisible();
  await page.getByRole("button", { name: "Clear" }).click();
  await expect(page.getByAltText("Captured screen")).toHaveCount(0);
  await page.getByRole("button", { name: "Quit Screen Buddy" }).click();
  await expect.poll(() => calls(page, "quit_app")).toHaveLength(1);
});

test("the pill opens settings directly and hands its screenshot to the Buddy window", async ({
  page,
}, info) => {
  await openDesktop(page, "pill");
  await page.getByRole("button", { name: "Buddy settings" }).click();
  await page.setViewportSize(panel);
  await expect(page.getByRole("dialog", { name: "Buddy settings" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("pill-settings.png") });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await captureInPill(page);
  await page.getByRole("button", { name: "Try a cube" }).click();
  await page.getByRole("button", { name: "View in 3D" }).click();
  await expect(page.getByRole("dialog").locator("canvas")).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Explore models" })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("desktop-model.png") });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Open Buddy window" }).click();
  await expect.poll(() => calls(page, "open_main")).toHaveLength(1);
  expect(await calls(page, "open_main")).toEqual([
    {
      study: {
        screenshot: expect.objectContaining({ width: 1280, height: 800, display }),
        reply: expect.objectContaining({ question: "Show me a cube", mode: "demo" }),
      },
    },
  ]);
});

test("the app stays usable if another program owns the shortcut or capture fails", async ({
  page,
}) => {
  await openDesktop(page, "pill", { failCapture: true, shortcut: false });
  await page.getByRole("button", { name: "Capture", exact: true }).click();
  await page.setViewportSize(panel);
  await expect(page.getByRole("alert")).toContainText("Could not capture");
  await expect(page.getByText(/Another app is using Ctrl\+Shift\+Space/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Capture screen" })).toBeEnabled();
  await expectAccessible(page);
  await page.getByRole("button", { name: "try again" }).click();
  await expect(page.getByText("captures your screen")).toBeVisible();
});

test("overlay accepts only valid marks and renders transparent passive cards", async ({ page }) => {
  await openDesktop(page, "overlay");
  await emit(page, "annotations", [
    { type: "pointer", x: 0.8, y: 0.5 },
    { type: "card", x: 0.3, y: 0.2, title: "Step", body: "Notice the loop." },
  ]);
  await expect(page.getByText("Notice the loop.")).toBeVisible();
  await expect(page.locator(".sb-ink")).toHaveCSS("pointer-events", "none");
  await expect(page.locator("body")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(page.getByRole("button")).toHaveCount(0);
  await emit(page, "annotations", [{ type: "pointer", x: 1.2, y: 0.9 }]);
  await expect(page.locator(".sb-ink")).toHaveCount(0);
  await emit(page, "annotations", [{ type: "pointer", x: 0.3, y: 0.7 }]);
  await expect(page.locator(".sb-cursor")).toBeVisible();
  await emit(page, "annotations", []);
  await expect(page.locator(".sb-overlay")).toHaveCount(0);
});

for (const [provider, name] of [
  ["anthropic", "Anthropic"],
  ["openai", "OpenAI"],
] as const) {
  test(`the pill sends one confirmed image to ${name} without handling the key`, async ({
    page,
  }) => {
    await openDesktop(page, "pill", { provider, savedKeys: [provider] });
    await captureInPill(page);
    await expect(page.getByText("Sending shares this image with " + name)).toBeVisible();
    await page.getByLabel("Your question").fill("Where is the maximum?");
    expect(await calls(page, "ask_provider")).toHaveLength(0);
    await page.getByRole("button", { name: "Send question" }).click();
    await expect(page.getByText("Look at the maximum.")).toBeVisible({ timeout: 3000 });
    const requests = (await calls(page, "ask_provider")) as { body: string }[];
    expect(requests).toEqual([
      { id: expect.any(String), provider, body: expect.stringContaining("Where is the maximum?") },
    ]);
    expect(requests[0]!.body.match(/image\/jpeg/g)).toHaveLength(1);
    await expect
      .poll(() => calls(page, "show_annotations"))
      .toEqual([{ annotations: [{ type: "pointer", x: 0.5, y: 0.4 }], display }]);
  });
}

test("the shortcut can retake a screen while exploring a model", async ({ page }) => {
  await openDesktop(page, "pill");
  await captureInPill(page);
  await page.getByRole("button", { name: "Try a cube" }).click();
  await page.getByRole("button", { name: "View in 3D" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await emit(page, "capture-requested");
  await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 2500 });
  await expect(page.getByRole("button", { name: "Mark the center" })).toBeVisible();
  expect(await calls(page, "capture_screen")).toHaveLength(2);
  expect(await calls(page, "ask_provider")).toHaveLength(0);
});
