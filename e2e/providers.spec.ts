import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFile } from "node:fs/promises";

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
