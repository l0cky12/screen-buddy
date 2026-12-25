// Installs a Windows package, uses the installed app and uninstalls it again.
//   node --experimental-strip-types scripts/smoke-windows.mts path/to/installer
// The MSI needs an elevated prompt. Close Screen Buddy first.
// An elevated run sets a WebView2 machine policy for this app and removes it at the end.
import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import path from "node:path";

const port = 18309;
const name = "Screen Buddy";
const installer = path.resolve(process.argv[2] ?? "");
const msi = installer.endsWith(".msi");
const folder = path.join(msi ? process.env.ProgramFiles! : process.env.LOCALAPPDATA!, name);
const exe = path.join(folder, "screen-buddy.exe");
const debugFlag = `--remote-debugging-port=${port}`;
const argumentPolicy =
  "HKLM\\SOFTWARE\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments";
const policyValue = [argumentPolicy, "/v", path.basename(exe), "/f"];

function elevated(): boolean {
  const script = `([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
    ).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)`;
  const out = execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" });
  return out.trim() === "True";
}

function uninstallCommand(): string | undefined {
  const uninstall = "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall";
  const script = `Get-ItemProperty 'HKCU:\\${uninstall}\\*', 'HKLM:\\${uninstall}\\*' -ErrorAction Ignore |
    Where-Object DisplayName -eq '${name}' | ForEach-Object UninstallString; exit 0`;
  const out = execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" });
  return out.trim() || undefined;
}

function shortcuts(): string[] {
  const script = `'Programs', 'CommonPrograms', 'Desktop', 'CommonDesktopDirectory' |
    ForEach-Object { Get-ChildItem ([Environment]::GetFolderPath($_)) -Recurse -Filter '${name}.lnk' -ErrorAction Ignore } |
    ForEach-Object FullName; exit 0`;
  const out = execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" });
  return out.split(/\r?\n/).filter(Boolean);
}

function run(file: string, args: string[]) {
  const { status, error } = spawnSync(file, args, { stdio: "inherit", timeout: 180_000 });
  assert.equal(error, undefined);
  assert.equal(status, 0, `${path.basename(file)} ${args.join(" ")} failed`);
}

async function until(what: string, ready: () => boolean | Promise<boolean>) {
  for (const end = Date.now() + 30_000; Date.now() < end;) {
    if (await ready()) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.fail("Timed out waiting for " + what);
}

async function useApp() {
  // WebView2 ignores its environment variables in an elevated app and honors machine policy.
  // https://learn.microsoft.com/microsoft-edge/webview2/concepts/security
  const byPolicy = elevated();
  if (byPolicy) run("reg", ["add", ...policyValue, "/d", debugFlag]);
  const app = spawn(exe, {
    stdio: "inherit",
    env: {
      ...process.env,
      // The first-run wizard hides the windows this test drives.
      SCREEN_BUDDY_SKIP_SETUP: "1",
      ...(byPolicy ? {} : { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: debugFlag }),
    },
  });
  const exited = once(app, "exit");
  try {
    const endpoint = `http://127.0.0.1:${port}`;
    await until("the app window", () =>
      fetch(endpoint + "/json/list").then(
        async (reply) => (await reply.text()).includes("overlay.html"),
        () => false,
      ),
    );
    const browser = await chromium.connectOverCDP(endpoint);
    const page = async (file: string) => {
      const url = "http://tauri.localhost/" + file;
      const find = () =>
        browser
          .contexts()
          .flatMap((context) => context.pages())
          .find((candidate) => candidate.url() === url);
      await until(url, () => find() !== undefined);
      return find()!;
    };
    const main = await page("");
    const pill = await page("pill.html");
    const overlay = await page("overlay.html");

    await main.getByRole("button", { name: "Why is the outer core liquid?" }).click();
    await main.getByText(/magnetic field/).waitFor();
    await main.getByRole("button", { name: "View in 3D" }).click();
    await main.getByRole("dialog").locator("canvas").waitFor();
    await main.keyboard.press("Escape");
    console.log("ok   a lesson and its 3D model work in demo mode");

    await main.getByRole("button", { name: "Capture screen" }).click();
    await main.getByAltText("Screen capture").waitFor();
    await main.getByRole("button", { name: /Mark a spot/ }).click();
    await main.getByRole("button", { name: "Mark this spot" }).click();
    await main.getByRole("button", { name: "Show on screen" }).click();
    await overlay.locator(".sb-cursor").waitFor({ state: "attached" });
    await pill.getByRole("button", { name: "Hide marks" }).click();
    await overlay.locator(".sb-cursor").waitFor({ state: "detached" });
    console.log("ok   a capture is marked over the screen and cleared from the pill");

    await pill.getByRole("button", { name: "Quit Screen Buddy" }).click();
    const [code] = (await exited) as [number | null];
    assert.equal(code, 0);
    console.log("ok   the pill quits the app");
  } finally {
    app.kill();
    if (byPolicy) run("reg", ["delete", ...policyValue]);
  }
}

assert.ok(existsSync(installer), "Pass the path of an .exe or .msi installer");
assert.equal(uninstallCommand(), undefined, name + " is already installed");
if (msi) run("msiexec", ["/i", installer, "/qn", "/norestart"]);
else run(installer, ["/S"]);
try {
  assert.ok(existsSync(exe), exe + " is missing");
  assert.ok(uninstallCommand(), "Windows does not list the app as installed");
  const links = shortcuts();
  assert.ok(
    links.some((link) => link.includes("Start Menu")),
    "There is no Start menu shortcut",
  );
  console.log("ok   installed with", links.length, "shortcuts");
  await useApp();
} finally {
  if (msi) run("msiexec", ["/x", installer, "/qn", "/norestart"]);
  else run(path.join(folder, "uninstall.exe"), ["/S"]);
}
// The NSIS uninstaller hands over to a copy of itself and returns early.
await until("the uninstaller", () => !existsSync(exe) && !uninstallCommand());
assert.deepEqual(shortcuts(), []);
console.log("ok   uninstalled");
process.exit(0);
