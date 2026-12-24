import { invoke } from "@tauri-apps/api/core";
import { listen as listenTo } from "@tauri-apps/api/event";
import {
  MAX_IMAGE_CHARS,
  type Annotation,
  type ExplainRequest,
  type Mode,
  type Provider,
} from "@screen-buddy/annotations";
import { explainThrough, type Send } from "@screen-buddy/annotations/providers";
import { loadStill, type Capture, type Listen, type Reply, type Still } from "@screen-buddy/ui";

// The other half of this contract is `src-tauri/src/commands.rs`.

/** State the Rust side owns and both windows follow. */
export interface Desktop {
  provider: Mode;
  savedKeys: Provider[];
  /** False where keys only last until the app quits. */
  keysPersist: boolean;
  /** Whether Ctrl+Shift+Space belongs to this app. */
  shortcut: boolean;
  pill: boolean;
  marks: boolean;
}

/** Names the captured display. Only the Rust side looks inside. */
type Display = Readonly<Record<string, unknown>>;
export type Screenshot = Still & { display: Display };
/** What the pill hands over when the student opens the full window. */
export type Handover = { screenshot: Screenshot; reply?: Reply };

/** Commands reject with a message that is ready to show. */
async function call<T = void>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (issue) {
    throw new Error(typeof issue === "string" ? issue : "Screen Buddy hit a problem. Try again.", {
      cause: issue,
    });
  }
}

type RawDesktop = Omit<Desktop, "provider"> & { provider: Provider | null };
const readDesktop = (raw: RawDesktop): Desktop => ({ ...raw, provider: raw.provider ?? "demo" });

export const enableShortcut = () => call("enable_shortcut");
export const setPanelOpen = (open: boolean) => call("set_panel_open", { open });
export const setPillVisible = (visible: boolean) => call("set_pill_visible", { visible });
export const openMain = (study?: Handover) => call("open_main", { study });
export const useProvider = (provider: Mode, apiKey?: string) =>
  call("use_provider", { provider: provider === "demo" ? null : provider, apiKey });
export const forgetKey = (provider: Provider) => call("forget_key", { provider });
export const quit = () => call("quit_app");

function subscribe<T>(name: string, handle: (payload: T) => void, ready = () => {}) {
  let active = true;
  const stop = listenTo<T>(name, ({ payload }) => {
    if (active) handle(payload);
  });
  void stop.then(ready, ready);
  return () => {
    active = false;
    void stop.then((unlisten) => unlisten()).catch(() => {});
  };
}

/** Reports the current state, then every change. */
export const onDesktop = (handle: (desktop: Desktop) => void) =>
  // Read only once the listener is in place, so no change can fall in between.
  subscribe<RawDesktop>(
    "desktop-changed",
    (raw) => handle(readDesktop(raw)),
    () => {
      void call<RawDesktop>("load_desktop").then(
        (raw) => handle(readDesktop(raw)),
        () => {},
      );
    },
  );
export const onCaptureRequested = (handle: () => void) => subscribe("capture-requested", handle);
export const onHandover = (handle: (study: Handover) => void) => subscribe("open-main", handle);
export const onMainClosed = (handle: () => void) => subscribe("main-closed", handle);
export const onAnnotations = (handle: (marks: unknown) => void) => subscribe("annotations", handle);

export async function captureScreen(): Promise<Screenshot> {
  const { dataUrl, display, ...size } = await call<{
    dataUrl: string;
    width: number;
    height: number;
    display: Display;
  }>("capture_screen");
  const still =
    dataUrl.length > MAX_IMAGE_CHARS ? await loadStill(dataUrl) : { url: dataUrl, ...size };
  return { ...still, display };
}

export const showMarks = (annotations: Annotation[], { display }: Screenshot) =>
  call("show_annotations", { annotations, display });
export const hideMarks = () => call("hide_annotations");

export const toCapture = (screenshot: Screenshot): Capture => ({
  url: screenshot.url,
  width: screenshot.width,
  height: screenshot.height,
  show: (marks) => showMarks(marks, screenshot),
});

const send: Send = async (provider, body, signal) => {
  signal.throwIfAborted();
  const id = crypto.randomUUID();
  const cancel = () => void call("cancel_request", { id }).catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const reply = await call<{ status: number; body: string }>("ask_provider", {
      id,
      provider,
      body,
    });
    return new Response(reply.body, { status: reply.status });
  } finally {
    signal.removeEventListener("abort", cancel);
  }
};

/** The Rust side adds the saved key, so it never enters this page. */
export const explain = (request: ExplainRequest, signal: AbortSignal) =>
  explainThrough(request, send, { signal });

export const listen: Listen = async (signal) => {
  const stop = () => void call("stop_dictation").catch(() => {});
  signal.addEventListener("abort", stop, { once: true });
  try {
    return await call<string>("dictate");
  } finally {
    signal.removeEventListener("abort", stop);
  }
};
