// Builds the desktop installers: `npm run package:windows` or `npm run package:macos`.
//
//   windows  NSIS (the per-user installer students download; no admin rights) and MSI (for IT
//            departments that deploy software). From WSL it hands over to Windows PowerShell,
//            because Tauri's Windows build cannot run inside WSL; see build-windows.ps1.
//   macos    Screen Buddy.app and a .dmg. Extra arguments go to `tauri build`, for example
//            `npm run package:macos -- --target universal-apple-darwin` for Intel and Apple silicon.
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const [target, ...extra] = process.argv.slice(2);
const script = fileURLToPath(new URL("./build-windows.ps1", import.meta.url));

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { stdio: "inherit", shell: process.platform === "win32" && command === "npm" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const powershell = (path: string) => [
  "-NoProfile",
  "-ExecutionPolicy",
  "Bypass",
  "-File",
  path,
  "-Task",
  "installer",
  "-Bundles",
  "nsis,msi",
];

run("npm", ["run", "build:desktop"]);
if (target === "windows") {
  if (process.platform === "win32") run("powershell.exe", powershell(script));
  else if (process.env.WSL_DISTRO_NAME) {
    const windowsPath = execFileSync("wslpath", ["-w", script], { encoding: "utf8" }).trim();
    run("powershell.exe", powershell(windowsPath));
  } else {
    console.error("Build the Windows installers on Windows, or from WSL on a Windows machine.");
    process.exit(1);
  }
} else if (target === "macos") {
  if (process.platform !== "darwin") {
    console.error("Build the macOS app on a Mac (or the release-macos workflow).");
    process.exit(1);
  }
  // The frontend is built above, so the bundler's own `beforeBuildCommand` is switched off.
  run("npm", [
    "run",
    "tauri",
    "-w",
    "@screen-buddy/desktop",
    "--",
    "build",
    "--ci",
    "--bundles",
    "app,dmg",
    "--config",
    JSON.stringify({ build: { beforeBuildCommand: "" } }),
    ...extra,
    "--",
    "--locked",
  ]);
} else {
  console.error("Usage: node scripts/install/package.mjs windows|macos [tauri build arguments]");
  process.exit(1);
}
