import { invoke } from "@tauri-apps/api/core";
import type { ProviderId } from "@screen-buddy/ai";
import { providers } from "@screen-buddy/ai/providers";
import { decodeWav, type AiSession, type Pcm, type Picture } from "@screen-buddy/visuals";
import { prepareDirs, tauriSpawn } from "../wizard/native";

/** The Rust side of visuals. See `src-tauri/src/visuals.rs`. */

const bytesOf = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

/** One clip per line from the computer's own voice (Windows SAPI, macOS `say`). */
export async function speak(lines: string[]): Promise<Pcm[]> {
  const clips = await invoke<string[]>("synthesize_speech", { lines });
  return clips.map((clip) => decodeWav(bytesOf(clip)));
}

/** The picture Codex saved for a thread, read from the app-owned Codex profile. */
export async function takePicture(threadId: string): Promise<Picture> {
  const image = await invoke<{
    base64: string;
    mediaType: Picture["mediaType"];
    width: number;
    height: number;
  }>("take_generated_image", { threadId });
  return {
    bytes: bytesOf(image.base64),
    mediaType: image.mediaType,
    width: image.width,
    height: image.height,
  };
}

/** Image generation alone took 44 s in the recorded run; video scripts take longer to write. */
const TIMEOUT_SECS = 300;

export function session(provider: ProviderId): AiSession {
  return {
    provider: providers[provider],
    spawn: tauriSpawn(TIMEOUT_SECS),
    dirs: () => prepareDirs(provider),
  };
}
