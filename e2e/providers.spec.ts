import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFile } from "node:fs/promises";

// Active workers can bypass Playwright route interception in WebKit.
// The offline suite runs with service workers enabled.
test.use({ serviceWorkers: "block" });

async function settings(page: Page, provider: "OpenAI" | "Anthropic") {
  await page.getByRole("button", { name: /Buddy settings/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: provider, exact: true }).click();
  return dialog;
}

test("the production route lists no keys, refuses non-JSON and validates images before billing", async ({
  request,
}) => {
  const status = await request.get("/api/explain");
  expect(await status.json()).toEqual({ providers: [] });
  expect(status.headers()["cache-control"]).toContain("no-store");
  const invalid = await request.post("/api/explain", { data: "text" });
  expect(invalid.status()).toBe(415);
  const malformed = await request.post("/api/explain", {
    data: {
      provider: "openai",
      question: "What is it?",
      image: "data:image/png;base64,AAAAAAAAAAAAAAAA",
    },
  });
  expect(malformed.status()).toBe(400);
  const noKey = await request.post("/api/explain", {
    data: {
      provider: "anthropic",
      question: "Why?",
      image:
        "data:image/webp;base64," +
        (await readFile("apps/web/public/samples/math.webp")).toString("base64"),
    },
  });
  expect(noKey.status()).toBe(401);
  expect(await noKey.json()).toHaveProperty("error");
});

test("an optional browser key only travels in the auth header, and storage requires opt-in", async ({
  page,
}, info) => {
  const requests: { key: string | undefined; body: string }[] = [];
  await page.route("**/api/explain", async (route) => {
    const request = route.request();
    if (request.method() === "GET") return route.fulfill({ json: { providers: [] } });
    requests.push({ key: request.headers()["authorization"], body: request.postData() ?? "" });
    await route.fulfill({
      json: {
        answer: "Note the pressure.",
        annotations: [
          { type: "pointer", x: 0.5, y: 0.3 },
          { type: "card", title: "Look here", x: 0.3, y: 0.8, body: "This is the center." },
        ],
      },
    });
  });
  await page.goto("/");
  const dialog = await settings(page, "OpenAI");
  const key = dialog.getByLabel("OpenAI API key");
  await key.fill("bad");
  await dialog.getByRole("button", { name: "Use OpenAI" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Check your API key");
  await key.fill("example-mock-credential");
  await page.screenshot({ path: info.outputPath("choose-provider.png") });
  await dialog.getByRole("button", { name: "Use OpenAI" }).click();
  await expect(page.getByText(/Sending shares one image with OpenAI/)).toBeVisible();
  expect(requests).toEqual([]);
  const ask = page.getByLabel("Your question");
  await ask.fill("What is under the crust?");
  await ask.press("Enter");
  await expect(page.getByText("Note the pressure.")).toBeVisible();
  expect(requests).toHaveLength(1);
  expect(requests[0]!.key).toBe("Bearer example-mock-credential");
  expect(requests[0]!.body).not.toContain("example-mock-credential");
  expect(JSON.parse(requests[0]!.body)).toEqual({
    provider: "openai",
    question: "What is under the crust?",
    image: expect.stringMatching(/^data:image\/jpeg;base64,/),
  });
  const saved = () => page.evaluate(() => localStorage.getItem("screen-buddy:key:openai"));
  expect(await saved()).toBeNull();
  await settings(page, "OpenAI");
  await dialog.getByLabel("Remember key on this device").check();
  await expect(dialog.getByText(/plain text/)).toBeVisible();
  await dialog.getByRole("button", { name: "Use OpenAI" }).click();
  expect(await saved()).toBe("example-mock-credential");
  await page.reload();
  await expect(page.getByRole("button", { name: /Demo mode/ })).toBeVisible();
  await settings(page, "OpenAI");
  await expect(key).toHaveValue("example-mock-credential");
  await dialog.getByRole("button", { name: "Forget saved key" }).click();
  await expect(key).toHaveValue("");
  expect(await saved()).toBeNull();
});

test("a hosted key works without local storage and malformed marks are never drawn", async ({
  page,
}) => {
  let authorization: string | undefined;
  let provider = "";
  await page.route("**/api/explain", async (route) => {
    const request = route.request();
    if (request.method() === "GET") return route.fulfill({ json: { providers: ["anthropic"] } });
    authorization = request.headers()["authorization"];
    provider = request.postDataJSON().provider;
    await route.fulfill({
      json: {
        answer: "Broken answer",
        annotations: [{ type: "pointer", x: 1.5, y: 0 }],
      },
    });
  });
  await page.goto("/");
  const dialog = await settings(page, "Anthropic");
  await expect(dialog.getByText(/key takes priority/)).toBeVisible();
  const violations = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(violations.violations.map((v) => v.id)).toEqual([]);
  await dialog.getByRole("button", { name: "Use Anthropic" }).click();
  await page.getByLabel("Your question").fill("Describe the picture");
  await page.keyboard.press("Enter");
  await expect(page.getByText(/answer was incomplete/)).toBeVisible();
  expect(authorization).toBeUndefined();
  expect(provider).toBe("anthropic");
  await expect(page.getByText("Broken answer")).toHaveCount(0);
  await expect(page.getByLabel("Your question")).toHaveValue("Describe the picture");
});

for (const action of ["cancel", "change image"] as const) {
  test(`a late reply is ignored after ${action}`, async ({ page }) => {
    const gate = Promise.withResolvers<void>();
    const received = Promise.withResolvers<void>();
    let submissions = 0;
    await page.route("**/api/explain", async (route) => {
      if (route.request().method() === "GET")
        return route.fulfill({ json: { providers: ["openai"] } });
      submissions++;
      received.resolve();
      await gate.promise;
      await route.fulfill({ json: { answer: "A reply to the old question", annotations: [] } });
    });
    await page.goto("/");
    const dialog = await settings(page, "OpenAI");
    await dialog.getByRole("button", { name: "Use OpenAI" }).click();
    await page.getByLabel("Your question").fill("What is that?");
    await page.keyboard.press("Enter");
    await received.promise;
    const cancelled = page.waitForEvent("requestfailed", {
      predicate: (req) => req.url().endsWith("/api/explain"),
    });
    await page
      .getByRole("button", { name: action === "cancel" ? "Cancel request" : "Math", exact: true })
      .click();
    await cancelled;
    gate.resolve();
    await expect(
      page.getByRole("heading", { name: action === "cancel" ? /inner core/ : /both roots/i }),
    ).toBeVisible();
    await expect(page.getByLabel("Your question")).toHaveValue(
      action === "cancel" ? "What is that?" : "",
    );
    await expect(page.getByText("A reply to the old question")).toHaveCount(0);
    expect(submissions).toBe(1);
  });
}

test("long questions and edge callouts stay usable on a phone and on a laptop", async ({
  page,
}, info) => {
  const question = "How do I read this? " + "x".repeat(780);
  const answer = "This answer is long. ".repeat(83) + "The end.";
  const body = "Test note. ".repeat(14).trim();
  const title = "An exceptionally long label for a small diagram";
  await page.route("**/api/explain", (route) =>
    route.fulfill({
      json:
        route.request().method() === "GET"
          ? { providers: ["openai"] }
          : {
              answer,
              annotations: [
                { type: "card", title, x: 0, y: 0, body },
                { type: "card", title: "Bottom right", x: 1, y: 1, body },
                { type: "card", title: "Beside the first", x: 0, y: 0, body },
                { type: "model3d", model: "cube", title: "X".repeat(48), caption: "Y".repeat(160) },
              ],
            },
    }),
  );
  await page.goto("/");
  const dialog = await settings(page, "OpenAI");
  await dialog.getByRole("button", { name: "Use OpenAI" }).click();
  await page.getByLabel("Your question").fill(question);
  await page.keyboard.press("Enter");
  await expect(page.getByText(answer)).toBeVisible();
  for (const [width, height] of [
    [1250, 800],
    [320, 700],
  ] as const) {
    await page.setViewportSize({ width, height });
    const image = (await page.locator(".picture").boundingBox())!;
    expect(image.height).toBeLessThan(550);
    expect((await page.locator(".reply").boundingBox())!.height).toBeLessThan(650);
    const notes = page.locator(".sb-notes");
    await notes.locator("summary").click();
    await expect(notes.getByRole("listitem")).toHaveCount(3);
    await expect(notes.getByText(title)).toBeVisible();
    await notes.locator("summary").click();
    for (const label of [/exceptionally long/, /Bottom right/, /Beside the first/]) {
      const pin = page.getByRole("button", { name: label });
      await pin.scrollIntoViewIfNeeded();
      expect(
        await pin.evaluate((el) => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return [0.25, 0.5, 0.75].every((offset) =>
            el.contains(document.elementFromPoint(x + width * offset, y + height / 2)),
          );
        }),
      ).toBe(true);
      await pin.click();
      const note = page.locator(".sb-pin-note:visible");
      await expect(note).toHaveText(body);
      const bounds = (await page.locator(".picture").boundingBox())!;
      for (const node of [pin, note]) {
        const rect = (await node.boundingBox())!;
        expect(rect.x).toBeGreaterThanOrEqual(bounds.x - 1);
        expect(rect.y).toBeGreaterThanOrEqual(bounds.y - 1);
        expect(rect.x + rect.width).toBeLessThanOrEqual(bounds.x + bounds.width + 1);
        expect(rect.y + rect.height).toBeLessThanOrEqual(bounds.y + bounds.height + 1);
      }
      await page.keyboard.press("Escape");
      await expect(note).toHaveCount(0);
    }
    await page.getByRole("button", { name: "View in 3D" }).click();
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.keyboard.press("Escape");
    await page.locator(".study").screenshot({ path: info.outputPath("long-" + width + ".png") });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
});

test("forgetting the active key also stops using it if settings close without saving", async ({
  page,
}) => {
  let requests = 0;
  await page.route("**/api/explain", async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { providers: [] } });
    requests++;
    await route.fulfill({ json: { answer: "Remote", annotations: [] } });
  });
  await page.goto("/");
  const dialog = await settings(page, "Anthropic");
  await dialog.getByLabel("Anthropic API key").fill("example-anthropic-credential");
  await dialog.getByLabel("Remember key on this device").check();
  await dialog.getByRole("button", { name: "Use Anthropic" }).click();
  await settings(page, "Anthropic");
  await dialog.getByRole("button", { name: "Forget saved key" }).click();
  await expect(dialog.getByLabel("Anthropic API key")).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: /Buddy settings, Demo mode/ })).toBeVisible({
    timeout: 2500,
  });
  await page.getByLabel("Your question").fill("Why is the outer core liquid?");
  await page.keyboard.press("Enter");
  await expect(page.getByText(/magnetic field/)).toBeVisible();
  expect(requests).toBe(0);
  await settings(page, "Anthropic");
  await expect(dialog.getByLabel("Anthropic API key")).toHaveValue("");
});

test("non-JSON hosting errors explain what to do and keep the draft", async ({ page }) => {
  let status = 413;
  await page.route("**/api/explain", async (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({ json: { providers: ["openai"] } });
    await route.fulfill({ status, contentType: "text/html", body: "<h1>Host diagnostics</h1>" });
  });
  await page.goto("/");
  const dialog = await settings(page, "OpenAI");
  await dialog.getByRole("button", { name: "Use OpenAI" }).click();
  const draft = page.getByLabel("Your question");
  await draft.fill("Explain the chart");
  for (const [code, message] of [
    [413, "smaller screenshot"],
    [504, "too long"],
    [429, "busy"],
    [502, "try again"],
  ] as const) {
    status = code;
    await draft.press("Enter");
    const error = page.getByRole("main").getByRole("alert");
    await expect(error).toContainText(message, { timeout: 2500 });
    await expect(error).not.toContainText("Host diagnostics");
    await expect(draft).toHaveValue("Explain the chart");
  }
});

for (const provider of ["OpenAI", "Anthropic"] as const) {
  test(`the production route handles ${provider} image requests with a local provider`, async ({
    page,
  }) => {
    await page.goto("/");
    const dialog = await settings(page, provider);
    await dialog.getByLabel(provider + " API key").fill("screen-buddy-fixture");
    await dialog.getByRole("button", { name: "Use " + provider }).click();
    await page.getByLabel("Your question").fill("What is under the crust?");
    await page.keyboard.press("Enter");
    await expect(page.getByText("Local test reply for " + provider)).toBeVisible();
    await expect(page.locator(".sb-cursor")).toHaveCount(1);
  });
}
