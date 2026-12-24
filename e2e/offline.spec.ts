import { expect, test } from "@playwright/test";

test("an offline reload opens every lesson and the globe without caching private data", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await expect
    .poll(() =>
      page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state),
    )
    .toBe("activated");
  await page.getByLabel("Your question").fill("My private draft");
  await page.evaluate(() => fetch("/api/explain"));
  const keys = await page.evaluate(async () => {
    const requests = await Promise.all(
      (await caches.keys()).map(async (name) => (await caches.open(name)).keys()),
    );
    return requests.flat().map((request) => new URL(request.url).pathname);
  });
  expect(keys).toContain("/");
  expect(keys.every((key) => key === "/" || /^\/(samples|_next\/static)\//.test(key))).toBe(true);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByLabel("Your question")).toHaveValue("");
  for (const subject of ["Math", "Code", "Apps", "Science"]) {
    await page.getByRole("button", { name: subject, exact: true }).click();
    await page.locator(".picture img").evaluate((image: HTMLImageElement) => image.decode());
    await expect(page.locator(".sb-ink")).toBeVisible();
  }
  await page.getByRole("button", { name: "Why is the outer core liquid?" }).click();
  await expect(page.getByText(/magnetic field/)).toBeVisible();
  await page.getByRole("button", { name: "View in 3D" }).click();
  await expect
    .poll(() =>
      page
        .locator("canvas")
        .evaluate(
          (canvas: HTMLCanvasElement) =>
            canvas.getContext("2d")!.getImageData(canvas.width / 2, canvas.height / 2, 1, 1)
              .data[3],
        ),
    )
    .toBe(255);
});
