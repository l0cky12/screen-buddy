import { expect, test } from "@playwright/test";

test("voice fills an editable draft, read-aloud stops and switching samples aborts listening", async ({
  page,
}) => {
  await page.addInitScript(() => {
    class MockMic {
      onresult?: (result: unknown) => void;
      onend?: () => void;
      start() {
        window.addEventListener(
          "test-voice",
          () => {
            this.onresult?.({ results: [[{ transcript: "  Why is the outer core liquid?  " }]] });
            this.onend?.();
          },
          { once: true },
        );
      }
      abort() {
        document.documentElement.dataset.stopped = "true";
        this.onend?.();
      }
    }
    Object.defineProperty(window, "SpeechRecognition", { value: MockMic });
    Object.defineProperty(window, "speechSynthesis", {
      value: {
        speak(utterance: SpeechSynthesisUtterance) {
          document.documentElement.dataset.spoken = utterance.text;
        },
        cancel() {
          delete document.documentElement.dataset.spoken;
        },
      },
    });
  });
  await page.goto("/");
  const mic = page.getByRole("button", { name: "Ask by voice" });
  const draft = page.getByRole("textbox", { name: "Your question" });
  await page.getByRole("button", { name: "Read aloud" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-spoken", /pressure/);
  await page.getByRole("button", { name: "Stop reading" }).click();
  await expect(page.locator("html")).not.toHaveAttribute("data-spoken");
  await mic.click();
  await expect(page.getByRole("button", { name: "Stop listening" })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("test-voice")));
  await expect(draft).toHaveValue("Why is the outer core liquid?");
  await expect(draft).toBeFocused();
  await expect(page.getByRole("heading", { name: /inner core solid/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/magnetic field/)).toBeVisible();
  await mic.click();
  await page.getByRole("button", { name: "Math", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-stopped", "true");
  await page.evaluate(() => window.dispatchEvent(new Event("test-voice")));
  await expect(draft).toHaveValue("");
});

test("devices without speech support keep text input available", async ({ page }) => {
  await page.addInitScript(() => {
    for (const name of ["SpeechRecognition", "webkitSpeechRecognition", "speechSynthesis"])
      Object.defineProperty(window, name, { value: undefined });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Ask by voice" }).click();
  await expect(page.getByText(/Voice input isn’t available/)).toBeVisible();
  await page.getByRole("button", { name: "Read aloud" }).click();
  await expect(page.getByText(/Read-aloud isn’t available/)).toBeVisible();
  await page.getByLabel("Your question").fill("Explain the mantle");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Explain the mantle" })).toBeVisible();
  await expect(page.getByText(/Read-aloud isn’t available/)).toBeHidden();
});
