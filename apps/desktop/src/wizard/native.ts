import { invoke } from "@tauri-apps/api/core";
import { providerIds, type Invocation, type ProcessEvent, type ProviderId } from "@screen-buddy/ai";
import { providers } from "@screen-buddy/ai/providers";
import { streamOf, toNative } from "../ai/native";

/** The Rust side of the first-run wizard. See `src-tauri/src/setup.rs`. */

/** Moved to `../ai` with the rest of the CLI bridge; re-exported so the wizard keeps its imports. */
export { prepareDirs, tauriSpawn, toNative } from "../ai/native";

export type Detection = {
  provider: ProviderId;
  state: "installed" | "missing" | "broken";
  path: string | null;
  /** Raw stdout of the version command; `providers[id].version.parse` reads it. */
  output: string;
  detail: string | null;
  elapsedMs: number;
};

export type SetupMode = { dryRunInstall: boolean; searchPathOverridden: boolean; dataDir: string };

export const setupMode = () => invoke<SetupMode>("setup_mode");
export const logStep = (step: string) => invoke<void>("log_step", { step }).catch(() => {});
export const finishSetup = () => invoke<void>("finish_setup");

/** Looks for one CLI and runs its version command. Calls for different providers run in parallel. */
export async function detectCli(provider: ProviderId): Promise<Detection> {
  const checks = [{ provider, args: providers[provider].version.args }];
  const [found] = await invoke<Detection[]>("detect_clis", { checks });
  if (!found) throw new Error(`no detection result for ${provider}`);
  return found;
}

export async function detectClis(): Promise<Record<ProviderId, Detection>> {
  const found = await Promise.all(providerIds.map(detectCli));
  return Object.fromEntries(found.map((d) => [d.provider, d])) as Record<ProviderId, Detection>;
}

/** The version the adapter reads out of the CLI's `--version` output, or `null`. */
export const versionOf = (d: Detection) => providers[d.provider].version.parse(d.output);

/** Runs a vendor installer. Yields its output; throws if it could not be started. */
export const installCli = (provider: ProviderId) =>
  streamOf<ProcessEvent>((onEvent) => invoke("install_cli", { provider, onEvent }));

/** Opens the CLI's own sign-in in a visible console. Resolves with its exit code when it closes. */
export async function signInConsole(invocation: Invocation) {
  const { code } = await invoke<{ code: number | null }>("start_sign_in", { invocation: toNative(invocation) });
  return code;
}
