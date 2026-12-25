import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

// The first-run wizard in the production desktop bundle, with the Rust side of setup.rs faked
// in the page. The answer is a real recorded Claude transcript (packages/ai/fixtures), replayed
// through the real adapter. Real installs and a real sign-in are the Windows Sandbox run
// (scripts/install/sandbox/README.md).

const desktop = "http://127.0.0.1:18308";
const claudeText = (
  JSON.parse(readFileSync(new URL("../packages/ai/fixtures/claude/text.json", import.meta.url), "utf8")) as {
    stdout: string;
  }
).stdout;

type Os = "windows" | "macos";
type Native = {
  os: Os;
  /** Which CLIs `find_clis` reports as present. Tests change it to simulate an install. */
  found: Record<string, boolean>;
  signedIn: boolean;
  /** What `install_cli` prints before exiting 1. `null`: the install succeeds. */
  installError: string | null;
};

async function openWizard(page: Page, native: Native) {
  await page.addInitScript(
    ({ native, claudeText }) => {
      type Raw = { index: number; message?: unknown; end?: true };
      const callbacks = new Map<number, (raw: Raw) => void>();
      let nextId = 1;
      const calls: { command: string; args: Record<string, unknown> }[] = [];
      const log: string[] = [];
      /** Sends `events` over a Tauri Channel the way the Rust side does, then ends it. */
      const stream = (channel: unknown, events: unknown[]) => {
        const send = callbacks.get((channel as { id: number }).id)!;
        events.forEach((message, index) => send({ index, message }));
        send({ index: events.length, end: true });
      };
      const installers = {
        windows: {
          command: "irm https://x.ai/cli/install.ps1 | iex",
          shell: "PowerShell",
          alternatives: [],
          page: "https://github.com/xai-org/grok-build",
        },
        macos: {
          command: "curl -fsSL https://chatgpt.com/codex/install.sh | sh",
          shell: "Terminal",
          alternatives: [
            {
              shell: "Terminal",
              command: "curl -fsSL https://chatgpt.com/codex/install.sh | CODEX_INSTALLER_USE_RELEASES_OPENAI_COM=false sh",
            },
          ],
          page: "https://github.com/openai/codex",
        },
      };
      Object.assign(window, {
        wizardNative: native,
        wizardCalls: calls,
        wizardLog: log,
        __TAURI_INTERNALS__: {
          metadata: { currentWindow: { label: "setup" } },
          transformCallback(callback: (raw: Raw) => void) {
            callbacks.set(nextId, callback);
            return nextId++;
          },
          unregisterCallback(id: number) {
            callbacks.delete(id);
          },
          async invoke(command: string, args: Record<string, unknown> = {}) {
            calls.push({ command, args });
            const providers = ["claude", "codex", "grok"];
            switch (command) {
              case "setup_mode":
                return { dryRunInstall: false, searchPathOverridden: false, dataDir: "C:/sb", os: native.os };
              case "log_step":
                log.push(String(args.step));
                return null;
              case "find_clis":
                return providers.map((provider) => ({
                  provider,
                  path: native.found[provider] ? `C:/bin/${provider}.exe` : null,
                }));
              case "detect_clis":
                // Version commands took 3-17 s on a first launch. The cards must not wait for them.
                return new Promise(() => {});
              case "install_cli":
                setTimeout(() => {
                  const provider = String(args.provider);
                  if (native.installError === null) native.found[provider] = true;
                  stream(args.onEvent, [
                    { type: "stdout", chunk: "Downloading...\n" },
                    ...(native.installError ? [{ type: "stderr", chunk: native.installError }] : []),
                    { type: "exit", code: native.installError ? 1 : 0 },
                  ]);
                }, 300);
                return new Promise((resolve) => setTimeout(() => resolve(null), 350));
              case "install_options":
                return installers[native.os];
              case "open_link":
              case "finish_setup":
                return null;
              case "prepare_dirs":
                return { profileDir: `C:/sb/profiles/${args.provider}`, workDir: `C:/sb/work/${calls.length}` };
              case "start_sign_in":
                // The console closes; its exit code says nothing either way.
                return new Promise((resolve) => setTimeout(() => resolve({ code: 0 }), 300));
              case "run_cli": {
                const { args: cliArgs } = args.invocation as { args: string[] };
                const stdout =
                  cliArgs.join(" ") === "auth status" ? JSON.stringify({ loggedIn: native.signedIn }) : claudeText;
                setTimeout(() => {
                  const chunks = stdout.match(/[\s\S]{1,97}/g) ?? [];
                  stream(args.onEvent, [
                    ...chunks.map((chunk) => ({ type: "stdout", chunk })),
                    { type: "exit", code: native.signedIn ? 0 : 1 },
                  ]);
                }, 200);
                return new Promise((resolve) => setTimeout(() => resolve(null), 250));
              }
            }
            throw new Error(`unexpected command ${command}`);
          },
        },
      });
    },
    { native, claudeText },
  );
  await page.setViewportSize({ width: 780, height: 700 });
  await page.goto(desktop + "/setup.html");
}

const calls = (page: Page, command: string) =>
  page.evaluate(
    (command) =>
      (Reflect.get(window, "wizardCalls") as { command: string; args: unknown }[])
        .filter((c) => c.command === command)
        .map((c) => c.args),
    command,
  );
const log = (page: Page) => page.evaluate(() => Reflect.get(window, "wizardLog") as string[]);
const setNative = (page: Page, change: Partial<Native>) =>
  page.evaluate((change) => Object.assign(Reflect.get(window, "wizardNative") as Native, change), change);

async function expectAccessible(page: Page) {
  const audit = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(audit.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
}

test("cards show before any version check; terms, a real sign-in check, then a first answer", async ({ page }, info) => {
  await openWizard(page, { os: "windows", found: { claude: true }, signedIn: false, installError: null });
  const claude = page.getByRole("button", { name: /Claude.*Ready on this computer/ });
  // detect_clis never answers in this test, so the cards come from find_clis alone.
  await expect(claude).toBeEnabled();
  await expect(page.getByRole("button", { name: /ChatGPT.*We'll add it for you/ })).toBeEnabled();
  expect(await calls(page, "detect_clis")).toEqual([{ checks: [{ provider: "claude", args: ["--version"] }] }]);
  await expectAccessible(page);
  await page.screenshot({ path: info.outputPath("1-choose.png"), fullPage: true });

  await claude.click();
  await expect(page.getByRole("heading", { name: "Sign in to Claude" })).toBeFocused();
  const terms = page.getByRole("region", { name: "Before you sign in" });
  await expect(terms).toContainText("you must be 18 or older to use a Claude account");
  await expect(terms).toContainText("hasn't said clearly whether apps like Screen Buddy");
  await expect(page.getByText(/birthday|date of birth/i)).toHaveCount(0);
  const signIn = page.getByRole("button", { name: "Sign in to Claude" });
  await expect(signIn).toBeDisabled();
  // The terms, the steps and the button fit the wizard window without scrolling.
  await expect(signIn).toBeInViewport({ ratio: 1 });
  await terms.getByRole("button", { name: "Read Anthropic's terms" }).click();
  expect(await calls(page, "open_link")).toEqual([{ provider: "claude", page: "terms" }]);
  await expectAccessible(page);
  await page.screenshot({ path: info.outputPath("2-terms.png"), fullPage: true });

  await page.getByRole("checkbox", { name: "I've read this, and I meet Anthropic's age rule." }).check();
  await expect(signIn).toBeEnabled();
  expect(await log(page)).toContain("terms confirmed for claude (wording checked 2026-12-24)");

  // The student closes the console without signing in: it exits 0, but the check says no.
  await signIn.click();
  await expect(page.getByRole("alert")).toContainText("Sign-in didn't finish");
  await expect(page.getByRole("heading", { name: "Sign in to Claude" })).toBeVisible();
  const status = (await calls(page, "run_cli")) as { invocation: { args: string[]; env: Record<string, string> } }[];
  expect(status[0]!.invocation.args).toEqual(["auth", "status"]);
  expect(status[0]!.invocation.env.CLAUDE_CONFIG_DIR).toBe("C:/sb/profiles/claude");
  await page.screenshot({ path: info.outputPath("3-not-signed-in.png"), fullPage: true });

  await setNative(page, { signedIn: true });
  await signIn.click();
  await expect(page.getByRole("heading", { name: "Ask your first question" })).toBeFocused();
  await page.getByRole("button", { name: "Ask Claude" }).click();
  await expect(page.getByText("Claude says")).toBeVisible();
  await expect(page.getByRole("button", { name: "Start using Screen Buddy" })).toBeVisible();
  await expect(page.locator(".answer p")).toContainText(/photosynthesis|light|sugar|glucose/i);
  await expectAccessible(page);
  await page.screenshot({ path: info.outputPath("4-answer.png"), fullPage: true });
  await page.getByRole("button", { name: "Start using Screen Buddy" }).click();
  await expect.poll(() => calls(page, "finish_setup")).toHaveLength(1);
  expect(await log(page)).toEqual(
    expect.arrayContaining([
      expect.stringMatching(/^found claude=yes codex=no grok=no \(\d+ ms\)$/),
      expect.stringMatching(/^sign-in ended for claude: console 0, status signed_out/),
      expect.stringMatching(/^sign-in ended for claude: console 0, status signed_in/),
      "first answer shown (claude)",
    ]),
  );
});

test("a school laptop that blocks the download gets manual steps, and Check again finds Grok", async ({
  page,
}, info) => {
  await openWizard(page, {
    os: "windows",
    found: {},
    signedIn: true,
    installError:
      "File C:\\Users\\sam\\AppData\\Local\\Temp\\install.ps1 cannot be loaded because running scripts is disabled on this system.",
  });
  await page.getByRole("button", { name: /Grok.*We'll add it for you/ }).click();
  await expect(page.getByRole("heading", { name: "Adding Grok to your computer" })).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("This computer blocked the download");
  await expect(page.getByText("running scripts is disabled")).toBeHidden();
  await expectAccessible(page);
  await page.screenshot({ path: info.outputPath("1-blocked.png"), fullPage: true });

  await page.getByRole("button", { name: "Show me how to add it" }).click();
  await expect(page.getByRole("heading", { name: "Add Grok yourself" })).toBeFocused();
  await expect(page.getByText("Click Start, type PowerShell, and press Enter.")).toBeVisible();
  await expect(page.getByLabel("Command for PowerShell")).toHaveText("irm https://x.ai/cli/install.ps1 | iex");
  await expect(page.getByText(/ask your school's IT team to install Grok Build from xAI/i)).toBeVisible();
  await expectAccessible(page);
  await page.screenshot({ path: info.outputPath("2-manual.png"), fullPage: true });

  await page.getByRole("button", { name: "Check again" }).click();
  await expect(page.getByRole("alert")).toContainText("We still can't find Grok");
  await page.getByRole("button", { name: "xAI's install page" }).click();
  expect(await calls(page, "open_link")).toEqual([{ provider: "grok", page: "install" }]);

  // The student ran the command in PowerShell.
  await setNative(page, { found: { grok: true } });
  await page.getByRole("button", { name: "Check again" }).click();
  await expect(page.getByRole("heading", { name: "Sign in to Grok" })).toBeFocused();
  await expect(page.getByRole("region", { name: "Before you sign in" })).toContainText("Grok Build plans that started as Cursor plans");
  expect(await log(page)).toContain("found grok after a manual install");
});

test("on a Mac the wizard gives Terminal steps and installs end on the sign-in screen", async ({ page }, info) => {
  await openWizard(page, { os: "macos", found: {}, signedIn: true, installError: "Installer exited with code 1" });
  await page.getByRole("button", { name: /ChatGPT/ }).click();
  await expect(page.getByRole("alert")).toContainText("We couldn't add ChatGPT");
  await page.getByRole("button", { name: "Add it myself" }).click();
  await expect(page.getByText("Press Command and Space together, type Terminal, and press Return.").first()).toBeVisible();
  await expect(page.getByText(/paste it into Terminal, and press Return/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "If that doesn't work" })).toBeVisible();
  await expectAccessible(page);
  await page.screenshot({ path: info.outputPath("1-manual-mac.png"), fullPage: true });

  await page.getByRole("button", { name: "Back" }).click();
  await setNative(page, { installError: null });
  await page.getByRole("button", { name: /ChatGPT/ }).click();
  await expect(page.getByRole("heading", { name: "Sign in to ChatGPT" })).toBeFocused();
  await expect(page.getByText(/with a Terminal window beside it/)).toBeVisible();
  await expect(page.getByRole("region", { name: "Before you sign in" })).toContainText(
    "If you're under 18, you need a parent's or guardian's permission.",
  );
  await expectAccessible(page);
  await page.screenshot({ path: info.outputPath("2-signin-mac.png"), fullPage: true });
});
