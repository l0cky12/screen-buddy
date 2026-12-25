/** The workspace's Tauri side: files under the app's local data folder, and the AI runner. */
import { invoke } from "@tauri-apps/api/core";
import { providerIds } from "@screen-buddy/ai";
import type { FileSystemPort } from "@screen-buddy/workspace/store";
import { createWorkspaceStore } from "@screen-buddy/workspace/store";
import { detectClis, prepareDirs, tauriSpawn } from "../wizard/native";
import type { WorkspaceDeps } from "./useWorkspace";

/** A FileSystemPort over the `workspace_*` commands in `src-tauri/src/workspace.rs`. */
export function tauriFileSystem(): FileSystemPort {
  return {
    readText: (path) => invoke<string | null>("workspace_read_text", { path }),
    writeTextAtomic: (path, text) => invoke("workspace_write_text", { path, text }),
    async readBytes(path) {
      try {
        return new Uint8Array(await invoke<ArrayBuffer>("workspace_read_bytes", { path }));
      } catch (error) {
        if (error === "not_found") return null;
        throw error;
      }
    },
    // The bytes go as the raw request body, so a 50 MB PDF is not turned into a JSON number array.
    writeBytes: (path, bytes) => invoke("workspace_write_bytes", bytes, { headers: { path } }),
    list: (path) => invoke<string[]>("workspace_list", { path }),
    removeTree: (path) => invoke("workspace_remove_tree", { path }),
  };
}

/** Long enough for a few PDFs and a long answer, short enough that a hung CLI gives up. */
const ANSWER_TIMEOUT_SECS = 300;

export function desktopDeps(): WorkspaceDeps {
  return {
    store: createWorkspaceStore(tauriFileSystem()),
    spawn: tauriSpawn(ANSWER_TIMEOUT_SECS),
    prepareDirs,
    async findProviders() {
      const found = await detectClis();
      return providerIds.filter((id) => found[id].state === "installed");
    },
    openSetup: () => invoke("open_setup"),
  };
}
