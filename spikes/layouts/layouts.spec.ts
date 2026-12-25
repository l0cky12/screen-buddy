/**
 * Drives the same four tasks through each layout and counts every user action as it happens.
 * Clicks and steps come from the `me` helper below (not from reading the spec), so a layout that
 * needs an extra click shows up in the numbers.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type FileChooser, type Locator, type Page } from "@playwright/test";
import sharp from "sharp";

const here = dirname(fileURLToPath(import.meta.url));
const shots = join(here, "screenshots");
const out = join(here, "results");
mkdirSync(shots, { recursive: true });
mkdirSync(out, { recursive: true });

const LAYOUTS = ["sidebar", "canvas", "notebook"] as const;
const TASKS = ["1 Create topic", "2 Drop files", "3 Ask question", "4 Make diagram"] as const;

const PDF = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R 4 0 R]/Count 2>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj
4 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj
trailer<</Root 1 0 R/Size 5>>
%%EOF`;

async function photo() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="#cfe8d5"/><ellipse cx="320" cy="200" rx="240" ry="150" fill="#f7c6d0" stroke="#7a2e44" stroke-width="6"/><circle cx="320" cy="200" r="60" fill="#8e5bb5"/></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

type Counts = { clicks: number; steps: number };

/** Every user action goes through here, so the counts cannot drift from what the spec really did. */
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
    drop: async (l: Locator, files: { name: string; type: string; base64: string }[]) => {
      bump(false);
      await l.evaluate((el, list) => {
        const dt = new DataTransfer();
        for (const f of list) {
          const bytes = Uint8Array.from(atob(f.base64), (ch) => ch.charCodeAt(0));
          dt.items.add(new File([bytes], f.name, { type: f.type }));
        }
        for (const type of ["dragenter", "dragover", "drop"])
          el.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
      }, files);
    },
  };
}

type Box = { x: number; y: number; width: number; height: number };
const inside = (inner: Box, outer: Box) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

/** True when the whole element is on screen without scrolling the page, the board or an inner scroll box. */
async function fullyInView(page: Page, l: Locator, within?: Locator) {
  const box = await l.boundingBox();
  const view = page.viewportSize()!;
  if (!box || !inside(box, { x: 0, y: 0, width: view.width, height: view.height })) return false;
  const clip = within && (await within.boundingBox());
  return !clip || inside(box, clip);
}

for (const layout of LAYOUTS) {
  test(`layout: ${layout}`, async ({ page }) => {
    const me = meter();
    const pdf = { name: "cell-worksheet.pdf", type: "application/pdf", base64: Buffer.from(PDF).toString("base64") };
    const img = { name: "whiteboard-photo.png", type: "image/png", base64: (await photo()).toString("base64") };

    // Listen from the start: Playwright turns file-chooser interception on asynchronously, so a
    // listener added right before the keypress can lose the race and let the native dialog open.
    const chooser = new Promise<FileChooser>((resolve) => page.once("filechooser", resolve));
    await page.goto(`/?layout=${layout}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    // Task 1: create a topic.
    me.task(TASKS[0]);
    await me.fill(page.getByLabel(/^(Topic name|New topic)$/), "Cell biology");
    await me.click(page.getByRole("button", { name: "Create topic" }));
    await expect(page.getByRole("navigation", { name: "Your topics" }).getByRole("button", { name: "Cell biology" })).toBeVisible();

    // Task 2: drop a PDF and a photo.
    me.task(TASKS[1]);
    await me.drop(page.getByRole("group", { name: "Add sources" }), [pdf, img]);
    const sources = page.getByRole("list", { name: "Sources" }).getByRole("listitem");
    await expect(sources).toHaveCount(2);
    await expect(page.getByRole("status")).toContainText("Added 2 files");
    await page.screenshot({ path: join(shots, `${layout}-2-after-drop.png`) });

    // Task 3: ask a question and watch the canned answer stream in.
    me.task(TASKS[2]);
    await me.fill(page.getByLabel("Your question"), "What does the mitochondria do?");
    await me.click(page.getByRole("button", { name: "Ask", exact: true }));
    const answer = page.getByTestId("assistant-message");
    await expect(answer).toHaveAttribute("data-status", "complete");
    await expect(answer).toContainText("powerhouse of the cell");
    // "Readable" means the whole answer is visible with no scrolling of the page or of the chat box.
    const answerInView = await fullyInView(page, answer, page.getByRole("log", { name: "Chat" }));

    // Task 4: make a diagram.
    me.task(TASKS[3]);
    await me.click(page.getByRole("button", { name: "Make a diagram" }));
    const diagram = page.getByRole("img", { name: /^Diagram:/ });
    await expect(diagram).toBeVisible();
    await expect(page.getByRole("status")).toContainText("Your diagram is ready");
    const diagramInView = await fullyInView(page, page.locator("figure.diagram"));
    await page.screenshot({ path: join(shots, `${layout}-4-after-diagram.png`) });

    const axe = await new AxeBuilder({ page }).analyze();
    const byImpact = { critical: 0, serious: 0, moderate: 0, minor: 0 };
    for (const v of axe.violations) byImpact[(v.impact ?? "minor") as keyof typeof byImpact] += 1;
    const violations = axe.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, help: v.help }));

    // Not counted as tasks: keyboard reach, and the "Choose files" fallback actually works.
    await page.getByRole("button", { name: "Create topic" }).focus();
    let tabs = 0;
    const choose = page.getByRole("button", { name: "Choose files" });
    while (tabs < 40 && !(await choose.evaluate((el) => el === document.activeElement))) {
      await page.keyboard.press("Tab");
      tabs += 1;
    }
    expect(tabs, "Choose files should be reachable with Tab").toBeLessThan(40);
    await page.keyboard.press("Enter");
    await (await chooser).setFiles({ name: "extra.png", mimeType: "image/png", buffer: Buffer.from(img.base64, "base64") });
    await expect(sources).toHaveCount(3);

    const total = Object.values(me.tasks).reduce((a, c) => ({ clicks: a.clicks + c.clicks, steps: a.steps + c.steps }), { clicks: 0, steps: 0 });
    writeFileSync(
      join(out, `${layout}.json`),
      JSON.stringify({ layout, tasks: me.tasks, total, answerInView, diagramInView, axe: { byImpact, violations, rulesPassed: axe.passes.length, rulesIncomplete: axe.incomplete.length }, tabsToChooseFiles: tabs }, null, 2),
    );

    expect(byImpact.critical + byImpact.serious, JSON.stringify(violations)).toBe(0);
  });
}
