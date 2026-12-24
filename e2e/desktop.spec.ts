import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const desktop = "http://127.0.0.1:18308";

// Exercise the production desktop bundle in Chromium with the narrow native IPC contract.
// Window placement, real shortcuts and capture still need an OS-level smoke test.
async function openDesktop(page: Page, label: "main" | "overlay", failCapture = false) {
  await page.addInitScript(
    ({ label, failCapture }) => {
      type Callback = (event: { payload: unknown }) => void;
      const callbacks: Callback[] = [];
      const calls: { command: string; args: unknown }[] = [];
      Object.assign(window, {
        desktopCalls: calls,
        __TAURI_INTERNALS__: {
          metadata: { currentWindow: { label } },
          transformCallback(callback: Callback) {
            return callbacks.push(callback) - 1;
          },
          async invoke(command: string, args: { event: string; handler: number }) {
            calls.push({ command, args });
            if (command === "plugin:event|listen") {
              window.addEventListener(args.event, (e) =>
                callbacks[args.handler]!({ payload: (e as CustomEvent).detail }),
              );
              return args.handler;
            }
            if (command === "shortcut_available") return !failCapture;
            if (command === "capture_screen") {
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
              return { dataUrl: canvas.toDataURL("image/jpeg"), width: 1280, height: 800 };
            }
          },
        },
      });
    },
    { label, failCapture },
  );
  await page.setViewportSize(
    label === "main" ? { width: 310, height: 62 } : { width: 1366, height: 768 },
  );
  await page.goto(desktop);
  await expect.poll(() => calls(page, "plugin:event|listen")).toHaveLength(1);
}

const calls = (page: Page, command: string) =>
  page.evaluate(
    (command) =>
      (Reflect.get(window, "desktopCalls") as { command: string; args: unknown }[])
        .filter((call) => call.command === command)
        .map((call) => call.args),
    command,
  );

test("the desktop shortcut captures once, previews before asking, and clears marks", async ({
  page,
}, info) => {
  await openDesktop(page, "main");
  await expect(page.getByRole("button", { name: "Capture", exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath("pill.png"), omitBackground: true });
  await page.evaluate(() => {
    window.dispatchEvent(new Event("capture-requested"));
    window.dispatchEvent(new Event("capture-requested"));
  });
  await expect.poll(() => calls(page, "set_panel_open")).toEqual([{ open: true }]);
  await page.setViewportSize({ width: 410, height: 600 });
  await expect(page.getByAltText("Captured primary screen")).toBeVisible();
  expect(await calls(page, "capture_screen")).toHaveLength(1);
  expect(await calls(page, "show_annotations")).toHaveLength(0);
  await page.screenshot({ path: info.outputPath("before-sending.png"), omitBackground: true });
  await page.getByRole("button", { name: /Mark a spot/ }).click({ position: { x: 50, y: 100 } });
  await page.getByRole("button", { name: "Mark this spot" }).click();
  await expect(page.getByRole("button", { name: "Hide marks" })).toBeVisible();
  expect(await calls(page, "show_annotations")).toEqual([
    {
      annotations: [
        expect.objectContaining({ type: "box" }),
        expect.objectContaining({ type: "pointer", x: expect.closeTo(50 / 278.4, 2) }),
        expect.objectContaining({ type: "card" }),
      ],
    },
  ]);
  await page.screenshot({ path: info.outputPath("desktop-reply.png"), omitBackground: true });
  await page.getByRole("button", { name: "Collapse panel" }).click();
  await expect(page.getByRole("button", { name: "Hide", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Hide", exact: true }).click();
  await expect(page.getByRole("button", { name: "Retake" })).toBeVisible();
  await page.getByRole("button", { name: "Open panel" }).click();
  await page.getByRole("button", { name: "Show marks" }).click();
  await expect.poll(() => calls(page, "show_annotations")).toHaveLength(2);
  await page.getByRole("button", { name: "Clear" }).click();
  await expect(page.getByAltText("Captured primary screen")).toHaveCount(0);
  expect((await calls(page, "hide_annotations")).length).toBeGreaterThan(1);
  await page.getByRole("button", { name: "Quit Screen Buddy" }).click();
  await expect.poll(() => calls(page, "quit_app")).toHaveLength(1);
});

test("desktop can rotate local shapes and never saves credentials on disk", async ({
  page,
}, info) => {
  await openDesktop(page, "main");
  await page.getByRole("button", { name: "Capture", exact: true }).click();
  await page.setViewportSize({ width: 410, height: 600 });
  await page.getByRole("button", { name: "Try a cube" }).click();
  await page.getByRole("button", { name: "View in 3D" }).click();
  await expect(page.getByRole("dialog").locator("canvas")).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Explore models" })).toBeInViewport({
    ratio: 1,
  });
  await page.screenshot({ path: info.outputPath("desktop-model.png"), omitBackground: true });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /Buddy settings/ }).click();
  await page.getByRole("button", { name: "Anthropic", exact: true }).click();
  await expect(page.getByText("Remember key on this device")).toHaveCount(0);
  await page.getByLabel("Anthropic API key").fill("test-key-1234");
  await page.getByRole("button", { name: "Use Anthropic" }).click();
  await expect(page.getByText(/Sending shares this image with Anthropic/)).toBeVisible();
  expect(await page.evaluate(() => localStorage.length)).toBe(0);
  expect(await calls(page, "plugin:http|fetch")).toHaveLength(0);
});

test("desktop gives a fallback if another program owns the shortcut or capture fails", async ({
  page,
}) => {
  await openDesktop(page, "main", true);
  await page.getByRole("button", { name: "Capture", exact: true }).click();
  await page.setViewportSize({ width: 410, height: 600 });
  await expect(page.getByRole("alert")).toContainText("Could not capture");
  await expect(page.getByText(/shortcut is unavailable/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Capture screen" })).toBeEnabled();
  const audit = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(audit.violations.map((v) => v.id)).toEqual([]);
});

test("overlay accepts only valid marks and renders transparent passive cards", async ({ page }) => {
  await openDesktop(page, "overlay");
  const draw = (detail: unknown[]) =>
    page.evaluate((detail) => {
      window.dispatchEvent(new CustomEvent("annotations", { detail }));
    }, detail);
  await draw([
    { type: "pointer", x: 0.8, y: 0.5 },
    { type: "card", x: 0.3, y: 0.2, title: "Step", body: "Notice the loop." },
  ]);
  await expect(page.getByText("Notice the loop.")).toBeVisible();
  await expect(page.locator(".sb-ink")).toHaveCSS("pointer-events", "none");
  await expect(page.locator("body")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(page.getByRole("button")).toHaveCount(0);
  await draw([{ type: "pointer", x: 1.2, y: 0.9 }]);
  await expect(page.locator(".sb-ink")).toHaveCount(0);
  await draw([{ type: "pointer", x: 0.3, y: 0.7 }]);
  await expect(page.locator(".sb-cursor")).toBeVisible();
  await draw([]);
  await expect(page.locator(".sb-overlay")).toHaveCount(0);
});
