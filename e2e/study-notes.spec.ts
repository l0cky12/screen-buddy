import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import type { ProcessEvent } from "@screen-buddy/ai";
import { loadFixture, processEvents, withAnswer } from "../packages/study/src/testing.ts";

const desktop = "http://127.0.0.1:18308";

/** A one-page PDF with real text, built byte by byte so the xref offsets are exact. */
function onePagePdf(lines: string[]): Buffer {
  const text = lines
    .map((line, i) => `BT /F1 20 Tf 72 ${720 - i * 34} Td (${line}) Tj ET`)
    .join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const at = pdf.length;
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

const cards = {
  cards: [
    { front: "What does the Krebs cycle make?", back: "NADH, FADH2 and a little ATP" },
    { front: "Where does the Krebs cycle happen?", back: "In the mitochondria" },
    { front: "What goes into the Krebs cycle?", back: "Acetyl-CoA" },
  ],
};

/** The recorded Claude image answer, with its text swapped for flashcards in JSON. */
const cardsRun = processEvents(withAnswer(loadFixture("claude", "image"), JSON.stringify(cards)));
/** The recorded Claude image answer, as recorded. */
const imageRun = processEvents(loadFixture("claude", "image"));

/** Opens the study window. Each `run_cli` call replays the next of `runs`. */
async function openStudy(page: Page, runs: ProcessEvent[][]) {
  await page.addInitScript(
    ({ runs }) => {
      type Callback = (message: unknown) => void;
      const callbacks: Callback[] = [];
      const calls: { command: string; args: unknown }[] = [];
      Object.assign(window, {
        studyCalls: calls,
        __TAURI_INTERNALS__: {
          metadata: { currentWindow: { label: "study" } },
          transformCallback(callback: Callback) {
            return callbacks.push(callback) - 1;
          },
          unregisterCallback() {},
          async invoke(command: string, args: Record<string, unknown>) {
            calls.push({ command, args: JSON.parse(JSON.stringify(args)) });
            if (command === "prepare_dirs")
              return { profileDir: "C:/profiles/claude", workDir: "C:/work/1" };
            if (command === "run_cli") {
              // Stream the recording through the real Channel the way Rust does, then return.
              const channel = args.onEvent as { id: number };
              const events = runs.shift() ?? [];
              for (const [index, message] of events.entries()) {
                await new Promise((r) => setTimeout(r, 0));
                callbacks[channel.id]!({ index, message });
              }
              callbacks[channel.id]!({ index: events.length, end: true });
              return null;
            }
            throw new Error(`unexpected command ${command}`);
          },
        },
      });
    },
    { runs },
  );
  await page.setViewportSize({ width: 1366, height: 860 });
  await page.goto(desktop + "/study.html");
}

async function expectNoAxeViolations(page: Page) {
  const audit = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(
    audit.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`),
  ).toEqual([]);
}

test("mark a PDF, make 3 flashcards from the mark, review one, and write a note", async ({
  page,
}) => {
  await openStudy(page, [cardsRun]);
  await expect(page.getByRole("heading", { name: "Start studying" })).toBeVisible();
  await expectNoAxeViolations(page);

  // Open a PDF source.
  await page.locator('input[type="file"]').setInputFiles({
    name: "cells.pdf",
    mimeType: "application/pdf",
    buffer: onePagePdf(["Cellular respiration", "The Krebs cycle runs in the mitochondria."]),
  });
  await expect(page.getByRole("heading", { name: "cells.pdf" })).toBeVisible();
  await expect(page.getByText("Page 1 of 1")).toBeVisible();
  await expect(page.getByText("Drawing the page…")).toHaveCount(0);
  const canvas = page.getByRole("img", { name: "Page 1" });
  // The page really drew: some pixels are dark text, not all white.
  expect(
    await canvas.evaluate((c: HTMLCanvasElement) => {
      const data = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
      let dark = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i]! < 100) dark++;
      return dark;
    }),
  ).toBeGreaterThan(200);

  // Draw a mark by dragging across the top of the page.
  await page.getByRole("button", { name: "Mark an area" }).click();
  const box = (await page.getByTestId("draw-layer").boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.08, box.y + box.height * 0.05);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.1, { steps: 5 });
  await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.16, { steps: 5 });
  await page.mouse.up();
  await page.getByLabel("What is this part about?").fill("Krebs cycle");
  await page.getByRole("button", { name: "Save mark" }).click();
  const mark = page.getByRole("listitem", { name: "Mark 1: Krebs cycle" });
  await expect(mark).toBeVisible();
  await expect(mark).toContainText("page 1, top");
  await expect(page.getByRole("button", { name: "Mark 1: Krebs cycle" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark an area" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await expectNoAxeViolations(page);

  // Make 3 flashcards from the mark with the (replayed) AI.
  await mark.getByLabel("Flashcards to make").selectOption("3");
  await mark.getByRole("button", { name: "Make flashcards" }).click();
  await expect(mark.getByRole("status")).toContainText(
    "Made 3 flashcards in “Flashcards: cells.pdf”",
  );
  const [prepare, run] = await page.evaluate(
    () => (window as unknown as { studyCalls: { command: string; args: unknown }[] }).studyCalls,
  );
  expect(prepare?.command).toBe("prepare_dirs");
  expect(run?.command).toBe("run_cli");
  // Only the marked area went to the AI, as a PNG, with the student's note.
  const stdin = (run!.args as { invocation: { stdin: string } }).invocation.stdin;
  const content = JSON.parse(stdin).message.content as {
    type: string;
    source?: { media_type: string };
    text?: string;
  }[];
  expect(content.map((c) => c.type)).toEqual(["image", "text"]);
  expect(content[0]!.source!.media_type).toBe("image/png");
  expect(content[1]!.text).toContain("Make exactly 3 flashcards");
  expect(content[1]!.text).toContain("Krebs cycle");

  // Review one card.
  await mark.getByRole("button", { name: "Open the flashcards" }).click();
  await expect(page.getByRole("heading", { name: "Flashcards: cells.pdf" })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: /Box 1: new and missed cards.*\(3\)/ }),
  ).toBeVisible();
  await expectNoAxeViolations(page);
  await page.getByRole("button", { name: "Review 3 cards" }).click();
  await expect(page.getByRole("heading", { name: "Card 1 of 3" })).toBeVisible();
  await expect(page.getByText("What does the Krebs cycle make?")).toBeVisible();
  await page.getByRole("button", { name: "Show answer" }).click();
  await expect(page.getByText("NADH, FADH2 and a little ATP")).toBeVisible();
  await expectNoAxeViolations(page);
  await page.getByRole("button", { name: "I got it" }).click();
  await expect(page.getByRole("heading", { name: "Card 2 of 3" })).toBeVisible();
  await page.getByRole("button", { name: "Stop reviewing" }).click();
  await expect(page.getByRole("heading", { name: /Box 2: every day \(1\)/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Box 1: .*\(2\)/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Review 2 cards" })).toBeVisible();

  // Write a note linked to the PDF.
  await page.getByRole("button", { name: "New note" }).click();
  await page.getByLabel("Note title").fill("Krebs cycle");
  await page
    .getByLabel("Note text")
    .fill("# Krebs cycle\n\nRuns in the **mitochondria**.\n\n- makes NADH\n- makes FADH2");
  await page.getByRole("checkbox", { name: "cells.pdf" }).check();
  await expect(page.getByRole("status").filter({ hasText: /^Saved$/ })).toBeVisible();
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByRole("heading", { name: "Krebs cycle", level: 3 })).toBeVisible();
  await expect(page.locator(".study-preview strong")).toHaveText("mitochondria");
  await expectNoAxeViolations(page);

  // Search finds it by a word in the body, ignoring case.
  await page.getByLabel("Search your notes").fill("MITOCHONDRIA nadh");
  await expect(page.getByText("1 note found")).toBeVisible();
  await expect(page.locator(".study-snippet mark")).toHaveText(["mitochondria", "NADH"]);
  await page.getByLabel("Search your notes").fill("photosynthesis");
  await expect(page.getByText("0 notes found")).toBeVisible();
});

test("“Ask about this” sends the marked area to the chat", async ({ page }) => {
  await openStudy(page, [imageRun]);
  await page.locator('input[type="file"]').setInputFiles({
    name: "cells.pdf",
    mimeType: "application/pdf",
    buffer: onePagePdf(["Cellular respiration"]),
  });
  await expect(page.getByText("Drawing the page…")).toHaveCount(0);
  await page.getByRole("button", { name: "Mark an area" }).click();
  await page.getByRole("button", { name: "Mark the whole page instead" }).click();
  await page.getByLabel("What is this part about?").fill("What is this page about?");
  await page.getByRole("button", { name: "Save mark" }).click();
  const mark = page.getByRole("listitem", { name: "Mark 1: What is this page about?" });

  // Edit the mark, then ask about it.
  await mark.getByRole("button", { name: "Edit" }).click();
  await mark.getByLabel("Your note on this mark").fill("Explain this page");
  await mark.getByRole("button", { name: "Save" }).click();
  const edited = page.getByRole("listitem", { name: "Mark 1: Explain this page" });
  await edited.getByRole("button", { name: "Ask about this" }).click();
  const chat = page.getByRole("region", { name: "Chat" });
  await expect(chat).toContainText(
    "Explain the part I marked in “cells.pdf” (the whole of page 1). My note on it: Explain this page",
  );
  await expect(chat).toContainText("This diagram shows a cutaway view of Earth");
  const [, run] = await page.evaluate(
    () =>
      (window as unknown as { studyCalls: { args: { invocation: { stdin: string } } }[] })
        .studyCalls,
  );
  const sent = JSON.parse(run!.args.invocation.stdin).message.content as { type: string }[];
  expect(sent.map((c) => c.type)).toEqual(["image", "text"]);
  await expectNoAxeViolations(page);

  // Delete the mark.
  await edited.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("listitem", { name: /Mark 1/ })).toHaveCount(0);
});
