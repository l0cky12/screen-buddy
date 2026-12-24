import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";

async function installShare(page: Page) {
  await page.addInitScript(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 360;
    const draw = canvas.getContext("2d")!;
    draw.fillStyle = "#5634ab";
    draw.fillRect(0, 0, canvas.width, canvas.height);
    const trackList: MediaStreamTrack[] = [];
    // Keep a stable mock object. WebKit can recreate the native mediaDevices wrapper.
    Object.defineProperty(navigator, "mediaDevices", {
      value: {
        getDisplayMedia: async (options: DisplayMediaStreamOptions) => {
          if (options.audio !== false || !options.video) throw Error("Expected video only");
          const stream = canvas.captureStream(5);
          trackList.push(...stream.getTracks());
          const frame = setInterval(() => {
            if (stream.active) draw.fillRect(0, 0, 10, 10);
            else clearInterval(frame);
          }, 80);
          return stream;
        },
      },
    });
    Object.defineProperty(window, "testTracks", { value: trackList });
  });
}

async function startSharing(page: Page) {
  await page.getByRole("button", { name: "Share screen" }).click();
  const preview = page.getByLabel("Live screen preview");
  await expect(preview).toBeVisible();
  await expect
    .poll(() => preview.evaluate((el: HTMLVideoElement) => el.readyState))
    .toBeGreaterThan(1);
}

async function tracks(page: Page) {
  return page.evaluate(() =>
    (Reflect.get(window, "testTracks") as MediaStreamTrack[]).map((track) => track.readyState),
  );
}

test("share is one click away, asks for video only and stops after one frame", async ({ page }) => {
  await installShare(page);
  const posts: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST") posts.push(request.url());
  });
  await page.goto("/");
  await startSharing(page);
  await page.getByRole("button", { name: "Capture frame" }).click();
  await expect(page.getByAltText("Screen capture")).toBeVisible();
  await expect.poll(() => tracks(page)).toEqual(["ended"]);
  const src = await page.getByAltText("Screen capture").getAttribute("src");
  expect(src).toMatch(/^data:image\/jpeg;base64,/);
  const frame = sharp(Buffer.from(src!.split(",")[1]!, "base64"));
  expect(await frame.metadata()).toMatchObject({ width: 640, height: 360 });
  const { dominant } = await frame.stats();
  expect(dominant.b).toBeGreaterThan(150);
  await startSharing(page);
  await page.getByLabel("Your question").fill("Can you mark the middle?");
  await page.getByRole("button", { name: "Send question" }).click();
  await expect(page.getByRole("button", { name: /Start here/ })).toBeVisible();
  await expect.poll(() => tracks(page)).toEqual(["ended", "ended"]);
  expect(posts).toEqual([]);
});

test("stopping in the app or the browser always ends the preview", async ({ page }) => {
  await installShare(page);
  await page.goto("/");
  await startSharing(page);
  await page.getByRole("button", { name: "Stop sharing" }).click();
  await expect.poll(() => tracks(page)).toEqual(["ended"]);
  await startSharing(page);
  await page.evaluate(() => {
    const track = (Reflect.get(window, "testTracks") as MediaStreamTrack[]).at(-1)!;
    track.stop();
    track.dispatchEvent(new Event("ended"));
  });
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(/No frame was sent/);
  await expect(page.getByLabel("Live screen preview")).toHaveCount(0);
  await startSharing(page);
  await page.getByRole("button", { name: "Code", exact: true }).click();
  await expect.poll(() => tracks(page)).toEqual(["ended", "ended", "ended"]);
});

test("a late picker result cannot reopen a stream after switching lessons", async ({ page }) => {
  await page.addInitScript(() => {
    const canvas = document.createElement("canvas");
    const stream = canvas.captureStream(2);
    Object.defineProperty(window, "testTracks", { value: stream.getTracks() });
    Object.defineProperty(navigator, "mediaDevices", {
      value: {
        getDisplayMedia: () =>
          new Promise<MediaStream>((resolve) => {
            window.addEventListener("selection-ready", () => resolve(stream), { once: true });
          }),
      },
    });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Share screen" }).click();
  await expect(page.getByRole("button", { name: "Share screen" })).toBeDisabled();
  await page.getByRole("button", { name: "Code", exact: true }).click();
  await page.evaluate(() => window.dispatchEvent(new Event("selection-ready")));
  await expect.poll(() => tracks(page)).toEqual(["ended"]);
  await expect(page.getByRole("heading", { name: /loop crash/ })).toBeVisible();
});

test("a denied picker gives a useful fallback and leaves the selected lesson intact", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "mediaDevices", {
      value: {
        getDisplayMedia: () => Promise.reject(new DOMException("Denied", "NotAllowedError")),
      },
    });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Share screen" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("upload a screenshot");
  await expect(page.getByRole("button", { name: "Share screen" })).toBeEnabled();
  await expect(page.getByRole("heading", { name: /inner core/ })).toBeVisible();
});

test("uploads scale down, mark the selected point and preserve the image on a failed replacement", async ({
  page,
}, info) => {
  const screenshot = await sharp({
    create: { width: 2880, height: 1620, channels: 3, background: "#efa182" },
  })
    .png()
    .toBuffer();
  await page.goto("/");
  const input = page.getByLabel("Choose screenshot");
  await input.setInputFiles({ name: "example.png", mimeType: "image/png", buffer: screenshot });
  const image = page.getByAltText("Uploaded screenshot");
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1920);
  const spot = page.getByRole("button", { name: "Mark a spot on this screenshot" });
  const before = (await spot.boundingBox())!;
  await spot.click({ position: { x: before.width * 0.75, y: before.height * 0.35 } });
  await page.getByLabel("Your question").fill("What happens here?");
  await page.keyboard.press("Enter");
  await expect(page.getByText(/Demo mode can mark a spot/)).toBeVisible();
  const rect = (await spot.boundingBox())!;
  const mark = (await page.locator(".sb-cursor").boundingBox())!;
  expect(Math.abs(mark.x - rect.x - rect.width * 0.75)).toBeLessThan(2);
  expect(Math.abs(mark.y - rect.y - rect.height * 0.35)).toBeLessThan(2);
  await page.screenshot({ path: info.outputPath("uploaded.png") });
  for (const [type, name, buffer, message] of [
    ["text/plain", "notes.txt", Buffer.from("hi"), "Choose a PNG"],
    ["image/png", "bad.png", Buffer.from("corrupted"), "couldn’t be opened"],
    ["image/png", "large.png", Buffer.alloc(15 * 1024 * 1024 + 1), "under 15 MB"],
  ] as const) {
    await input.setInputFiles({ mimeType: type, name, buffer });
    await expect(page.getByRole("main").getByRole("alert")).toContainText(message);
    await expect(image).toBeVisible();
  }
});

test("paste and drag-and-drop accept screenshots without leaving the lesson", async ({ page }) => {
  await page.goto("/");
  for (const type of ["paste", "drop"]) {
    await page.getByRole("button", { name: "Math", exact: true }).click();
    await page.evaluate(async (type) => {
      const transfer = new DataTransfer();
      const blob = await (await fetch("/samples/code.webp")).blob();
      transfer.items.add(new File([blob], "code.webp", { type: blob.type }));
      if (type === "paste") {
        // Firefox discards files passed to the ClipboardEvent constructor.
        const event = new ClipboardEvent("paste", { cancelable: true });
        Object.defineProperty(event, "clipboardData", { value: transfer });
        document.dispatchEvent(event);
      } else {
        const zone = document.querySelector(".study")!;
        for (const name of ["dragover", "drop"]) {
          zone.dispatchEvent(
            new DragEvent(name, { cancelable: true, bubbles: true, dataTransfer: transfer }),
          );
        }
      }
    }, type);
    await expect(page.getByAltText("Uploaded screenshot")).toBeVisible();
    await expect(page.getByText("Drop your screenshot here")).toHaveCount(0);
  }
});

test("dragging a zoomed screenshot pans it without selecting a new point", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Choose screenshot").setInputFiles("apps/web/public/samples/math.webp");
  await expect(page.getByAltText("Uploaded screenshot")).toBeVisible();
  await page.getByRole("button", { name: "Expand image" }).click();
  const dialog = page.getByRole("dialog");
  const viewport = dialog.getByRole("region", { name: "Expanded image" });
  await viewport.press("+");
  const image = dialog.locator(".picture img");
  const before = (await image.boundingBox())!;
  const middle = { x: before.x + before.width / 2, y: before.y + before.height / 2 };
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.down();
  await page.mouse.move(middle.x - 120, middle.y - 40, { steps: 6 });
  await page.mouse.up();
  const after = (await image.boundingBox())!;
  expect(Math.abs(after.x - before.x + 120)).toBeLessThan(1);
  expect(Math.abs(after.y - before.y + 40)).toBeLessThan(1);
  await expect(dialog.locator(".sb-spot")).toHaveCount(0);
  await page.mouse.click(middle.x, middle.y);
  await expect(dialog.locator(".sb-spot")).toBeVisible();
  const point = { x: (middle.x - after.x) / after.width, y: (middle.y - after.y) / after.height };
  await page.keyboard.press("Escape");
  await page.getByLabel("Your question").fill("Mark this spot");
  await page.keyboard.press("Enter");
  const rect = (await page.getByAltText("Uploaded screenshot").boundingBox())!;
  const mark = (await page.locator(".sb-cursor").boundingBox())!;
  expect(Math.abs(mark.x - rect.x - rect.width * point.x)).toBeLessThan(2);
  expect(Math.abs(mark.y - rect.y - rect.height * point.y)).toBeLessThan(2);
});

test("a keyboard user can mark an uploaded image, then remove it and return to the lesson", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/");
  await page.getByRole("button", { name: "Math", exact: true }).click();
  await page.getByLabel("Choose screenshot").setInputFiles("apps/web/public/samples/science.webp");
  const picker = page.getByRole("button", { name: "Mark a spot on this screenshot" });
  await picker.press("ArrowRight");
  await picker.press("Shift+ArrowUp");
  await expect(page.getByRole("status").filter({ hasText: "55% across, 49% down" })).toHaveCount(
    1,
    { timeout: 2500 },
  );
  await page.getByRole("button", { name: "Mark this spot" }).click();
  const box = (await picker.boundingBox())!;
  const pointer = (await page.locator(".sb-cursor").boundingBox())!;
  expect(Math.abs(pointer.x - box.x - box.width * 0.55)).toBeLessThan(2);
  expect(Math.abs(pointer.y - box.y - box.height * 0.49)).toBeLessThan(2);
  await page.locator(".study").screenshot({ path: info.outputPath("marked-phone.png") });
  const clear = page.getByRole("button", { name: "Clear image" });
  const hide = (await page.getByRole("button", { name: "Hide marks" }).boundingBox())!;
  expect((await clear.boundingBox())!.x).toBeGreaterThan(hide.x + hide.width);
  await page.getByLabel("Your question").fill("An unsent question");
  await clear.click();
  await expect(page.getByAltText("Uploaded screenshot")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /both roots/ })).toBeVisible();
  await expect(page.getByLabel("Your question")).toHaveValue("");
  await expect(page.getByRole("button", { name: "Math", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});
