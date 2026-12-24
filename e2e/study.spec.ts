import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("the first lesson and its marks work at desktop, tablet and phone widths", async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.evaluate(() => document.fonts.ready);
  await expect(page.getByRole("heading", { name: "Why is the inner core solid?" })).toBeVisible();
  await expect(page.getByText("It’s all about pressure.", { exact: false })).toBeVisible();
  await page.locator(".picture img").evaluate((element: HTMLImageElement) => element.decode());
  for (const [width, height] of [
    [1440, 900],
    [1280, 800],
    [960, 768],
    [768, 1024],
    [390, 844],
    [320, 700],
  ] as const) {
    await page.setViewportSize({ width, height });
    const image = await page.locator(".picture img").boundingBox();
    const overlay = await page.locator(".sb-ink").boundingBox();
    const brand = (await page.getByRole("link", { name: "Screen Buddy home" }).boundingBox())!;
    const links = (await page.getByRole("navigation").boundingBox())!;
    expect(links.x - brand.x - brand.width).toBeGreaterThan(10);
    expect(image).toEqual(overlay);
    expect(image!.width).toBeGreaterThan(width < 600 ? width * 0.85 : 430);
    expect(Math.abs(image!.width / image!.height - 1.6)).toBeLessThan(0.02);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    await page.screenshot({ path: testInfo.outputPath(`study-${width}.png`) });
    if (width === 320 || width === 1440)
      await page.screenshot({ path: testInfo.outputPath(`full-${width}.png`), fullPage: true });
  }
  await page.getByRole("button", { name: /Solid iron/ }).click();
  await expect(page.getByText(/Extreme pressure keeps/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByText(/Extreme pressure keeps/)).toBeHidden();
  await page.getByRole("button", { name: "Hide marks" }).click();
  await expect(page.locator(".sb-ink")).toHaveCount(0);
  await page.getByRole("button", { name: "Show marks" }).click();
  await page.getByRole("button", { name: "Expand image" }).click();
  await expect(page.getByRole("dialog").locator(".sb-ink")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("switches examples and teaches follow-ups offline", async ({ page }) => {
  const remote: string[] = [];
  page.on("request", (req) => {
    if (req.url().includes("/api/")) remote.push(req.url());
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Why is the outer core liquid?" }).click();
  await expect(page.getByText(/magnetic field/)).toBeVisible();
  await page.getByRole("button", { name: "How do we know what’s inside?" }).click();
  await expect(page.getByText(/seismic waves/i)).toBeVisible();
  await page.getByLabel("Your question").fill("Where is the best pizza?");
  await page.keyboard.press("Enter");
  await expect(page.locator(".answer")).toContainText("Demo mode");
  await expect(page.locator(".sb-ink")).toHaveCount(0);
  await page.getByRole("button", { name: "Why is the outer core liquid?" }).click();
  await expect(page.locator(".sb-ink")).toBeVisible();
  for (const [name, expected, next] of [
    ["Math", "Both roots", "Where is the vertex?"],
    ["Code", "loop crash", "How would you rewrite it?"],
    ["Apps", "read-only link", "Who can see my notes?"],
  ] as const) {
    await page.getByRole("button", { name, exact: true }).click();
    await expect(page.getByRole("heading", { name: new RegExp(expected, "i") })).toBeVisible();
    await page.locator(".picture img").evaluate((element: HTMLImageElement) => element.decode());
    await page.getByRole("textbox", { name: "Your question" }).fill(next);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: next })).toBeVisible();
  }
  expect(remote).toEqual([]);
});

test("the model draws real pixels, rotates and resets", async ({ page }, testInfo) => {
  await page.goto("/");
  await page.getByRole("button", { name: "View in 3D" }).click();
  const canvas = page.locator("canvas");
  await expect(canvas).toBeVisible();
  await expect
    .poll(() =>
      canvas.evaluate(
        (el: HTMLCanvasElement) =>
          el.getContext("2d")!.getImageData(el.width / 2, el.height / 2, 1, 1).data[3],
      ),
    )
    .toBe(255);
  const original = await canvas.screenshot();
  await page.screenshot({ path: testInfo.outputPath("globe.png") });
  await canvas.focus();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => Buffer.compare(original, await canvas.screenshot())).not.toBe(0);
  await page.getByRole("button", { name: "Reset rotation" }).click();
  await expect.poll(async () => Buffer.compare(original, await canvas.screenshot())).toBe(0);
  const bounds = (await canvas.boundingBox())!;
  await page.mouse.move(bounds.x + 100, bounds.y + 100);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 200, bounds.y + 130, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => Buffer.compare(original, await canvas.screenshot())).not.toBe(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "View in 3D" })).toBeFocused();
});

test("the starter lesson has no automated WCAG A or AA violations", async ({ page }) => {
  await page.goto("/");
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    result.violations.map((rule) => ({
      id: rule.id,
      targets: rule.nodes.map((node) => [node.target, node.failureSummary]),
    })),
  ).toEqual([]);
});

test("each model can be explored with a keyboard and buttons on a small screen", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto("/");
  await page.getByRole("button", { name: "View in 3D" }).click();
  const picker = page.getByRole("combobox", { name: "Explore models" });
  const dialog = page.getByRole("dialog");
  const canvas = dialog.locator("canvas");
  await expect(picker.locator("option")).toHaveCount(7);
  for (const name of ["cube", "atom", "pyramid", "cone", "sphere", "cylinder", "earth"]) {
    await picker.selectOption(name);
    await expect
      .poll(() =>
        canvas.evaluate((node: HTMLCanvasElement) => {
          const ctx = node.getContext("2d")!;
          return ctx.getImageData(node.width / 2, node.height / 2, 1, 1).data[3];
        }),
      )
      .toBe(255);
    const pixels = () => canvas.evaluate((node: HTMLCanvasElement) => node.toDataURL());
    const original = await pixels();
    await dialog.screenshot({ path: info.outputPath(name + ".png") });
    await page.getByRole("button", { name: "Rotate up" }).click();
    await expect.poll(async () => (await pixels()) !== original).toBe(true);
    await canvas.press("Home");
    await expect.poll(async () => (await pixels()) === original).toBe(true);
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "View in 3D" })).toBeFocused();
});

test("zoom keeps fine print and its annotations together on a phone", async ({ page }, info) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/");
  await page.getByRole("button", { name: "Code", exact: true }).click();
  const expand = page.getByRole("button", { name: "Expand image" });
  await expand.click();
  const dialog = page.getByRole("dialog");
  const image = dialog.locator(".picture img");
  const start = (await image.boundingBox())!;
  const plus = dialog.getByRole("button", { name: "Zoom in" });
  await expect(plus).toBeVisible();
  await plus.click();
  await plus.click();
  const enlarged = (await image.boundingBox())!;
  expect(enlarged.width).toBeGreaterThanOrEqual(start.width * 2 - 1);
  expect(Math.abs(enlarged.x + enlarged.width / 2 - 180)).toBeLessThan(2);
  const viewport = dialog.getByRole("region", { name: "Expanded image" });
  await viewport.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await image.boundingBox())!.x).toBeLessThan(enlarged.x);
  await page.screenshot({ path: info.outputPath("zoom-code.png") });
  const [screenshot, marks] = await dialog
    .locator(".picture img, .sb-ink")
    .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON()));
  expect(marks).toEqual(screenshot);
  await dialog.getByRole("button", { name: "Hide marks" }).click();
  await expect(dialog.locator(".sb-ink")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Reset zoom" }).click();
  expect((await image.boundingBox())!.width).toEqual(start.width);
  await expect(dialog.getByRole("button", { name: "Zoom out" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(expand).toBeFocused();
  await expect(page.locator(".sb-ink")).toHaveCount(0);
});
