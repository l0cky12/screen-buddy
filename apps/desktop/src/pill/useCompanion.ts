import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { Annotation, Point } from "@screen-buddy/annotations";
import { explainDemo } from "@screen-buddy/annotations/demo";
import { useVoice, type Reply } from "@screen-buddy/ui";
import * as native from "../native";
import { useDesktop } from "../useDesktop";

const message = (issue: unknown) =>
  issue instanceof Error ? issue.message : "Screen Buddy hit a problem. Try again.";

export function useCompanion() {
  const desktop = useDesktop();
  const [open, setOpen] = useState(false);
  const [modal, setModal] = useState<"model" | "settings" | null>(null);
  const [busy, setBusy] = useState(false);
  const [picture, setPicture] = useState<native.Screenshot | null>(null);
  const [focus, setFocus] = useState<Point>();
  const [reply, setReply] = useState<Reply | null>(null);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const voice = useVoice(native.listen);
  const job = useRef<AbortController | null>(null);
  const capturing = useRef(false);
  const drawing = useRef(Promise.resolve());
  const marks = reply?.explanation.annotations.filter((mark) => mark.type !== "model3d") ?? [];
  const model = reply?.explanation.annotations.find((mark) => mark.type === "model3d");

  function cancel() {
    job.current?.abort();
    job.current = null;
    setPending(false);
  }

  /** Drops whatever the student was asking or listening to. */
  function interrupt() {
    cancel();
    voice.stop();
    setError("");
  }

  /** Draws on the real screen, or takes the drawing down when `annotations` is empty. */
  function display(annotations: Annotation[]) {
    // A new capture must wait for any preceding show/hide before it hides the windows.
    drawing.current = drawing.current
      .then(() =>
        annotations.length && picture ? native.showMarks(annotations, picture) : native.hideMarks(),
      )
      .catch((issue) => setError(message(issue)));
    return drawing.current;
  }

  async function resize(next: boolean) {
    try {
      await native.setPanelOpen(next);
      if (!next) {
        voice.stop();
        setModal(null);
      }
      setOpen(next);
    } catch (issue) {
      setError(message(issue));
    }
  }

  function reset() {
    interrupt();
    setReply(null);
    setPicture(null);
    setFocus(undefined);
    setDraft("");
  }

  async function capture() {
    if (capturing.current) return;
    capturing.current = true;
    setModal(null);
    setBusy(true);
    reset();
    try {
      await drawing.current;
      setPicture(await native.captureScreen());
    } catch (issue) {
      setError(message(issue));
    } finally {
      if (!open) await resize(true);
      setBusy(false);
      capturing.current = false;
    }
  }

  const onShortcut = useEffectEvent(() => void capture());
  useEffect(() => {
    const unsubscribe = native.onCaptureRequested(() => onShortcut());
    return () => {
      unsubscribe();
      job.current?.abort();
    };
  }, []);

  function clear() {
    reset();
    void display([]);
  }

  function mark(point: Point) {
    interrupt();
    setFocus(point);
    setReply(null);
    void display([]);
  }

  async function openSettings() {
    if (!open) await resize(true);
    setModal("settings");
  }

  /** Continues in the full window with the same screenshot and answer. */
  async function openMain() {
    interrupt();
    try {
      await native.openMain(
        picture ? { screenshot: picture, reply: reply ?? undefined } : undefined,
      );
      if (open) await resize(false);
    } catch (issue) {
      setError(message(issue));
    }
  }

  async function ask(question: string) {
    if (!picture || capturing.current) return;
    interrupt();
    const request = new AbortController();
    job.current = request;
    setPending(true);
    const { provider } = desktop;
    try {
      const explanation =
        provider === "demo"
          ? explainDemo(question, undefined, focus)
          : await native.explain({ provider, image: picture.url, question }, request.signal);
      if (request.signal.aborted) return;
      setReply({ question, explanation, mode: provider });
      setDraft("");
      await display(explanation.annotations.filter((item) => item.type !== "model3d"));
    } catch (issue) {
      if (!request.signal.aborted) setError(message(issue));
    } finally {
      if (job.current === request) {
        job.current = null;
        setPending(false);
      }
    }
  }

  return {
    desktop,
    open,
    resize,
    modal,
    setModal,
    busy,
    capture,
    picture,
    focus,
    mark,
    clear,
    reply,
    draft,
    setDraft,
    pending,
    error,
    display,
    interrupt,
    openSettings,
    openMain,
    voice,
    marks,
    model,
    ask,
    cancel,
  };
}

export type Companion = ReturnType<typeof useCompanion>;
