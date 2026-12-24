import { invoke } from "@tauri-apps/api/core";
import { listen, type EventCallback } from "@tauri-apps/api/event";
import { fetch as nativeFetch } from "@tauri-apps/plugin-http";
import { MAX_IMAGE_CHARS, type Annotation, type Point } from "@screen-buddy/annotations";
import { explainDemo } from "@screen-buddy/annotations/demo";
import { requestExplanation } from "@screen-buddy/annotations/providers";
import { loadStill, type Connection, type Still } from "@screen-buddy/ui";

export const setOpen = (open: boolean) => invoke<void>("set_panel_open", { open });
export const quit = () => invoke<void>("quit_app");
export const shortcutAvailable = () => invoke<boolean>("shortcut_available");

export function subscribe<T>(name: string, handle: EventCallback<T>, failed: () => void) {
  let active = true;
  const stop = listen<T>(name, (event) => {
    if (active) handle(event);
  });
  void stop.catch(() => {
    if (active) failed();
  });
  return () => {
    active = false;
    void stop.then((unlisten) => unlisten()).catch(() => {});
  };
}

export async function capture(): Promise<Still> {
  const { dataUrl, width, height } = await invoke<{
    dataUrl: string;
    width: number;
    height: number;
  }>("capture_screen");
  if (dataUrl.length > MAX_IMAGE_CHARS) return loadStill(dataUrl);
  return { url: dataUrl, width, height };
}

export function draw(annotations: Annotation[]) {
  return annotations.length
    ? invoke<void>("show_annotations", { annotations })
    : invoke<void>("hide_annotations");
}

export async function answer(
  question: string,
  image: string,
  focus: Point | undefined,
  connection: Connection,
  signal: AbortSignal,
) {
  if (connection.provider === "demo") return explainDemo(question, undefined, focus);
  return requestExplanation(
    { provider: connection.provider, image, question },
    {
      apiKey: connection.apiKey,
      signal,
      fetch: (input, init) => {
        const headers = new Headers(init?.headers);
        // Tauri adds the webview Origin. Anthropic requires explicit consent
        // for requests with an Origin, even though the Rust client sends them.
        if (connection.provider === "anthropic")
          headers.set("anthropic-dangerous-direct-browser-access", "true");
        return nativeFetch(input, { ...init, headers, maxRedirections: 0 });
      },
    },
  );
}
