import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { Annotation, Explanation, Mode, Point } from "@screen-buddy/annotations";
import { ProviderError } from "@screen-buddy/annotations/providers";
import { useVoice, type Connection, type Still } from "@screen-buddy/ui";
import * as native from "./native";

type Reply = { question: string; explanation: Explanation; mode: Mode };

export function useCompanion() {
  const [open, setOpen] = useState(false);
  const [modal, setModal] = useState<"model" | "settings" | null>(null);
  const [shortcut, setShortcut] = useState(true);
  const [busy, setBusy] = useState(false);
  const [picture, setPicture] = useState<Still | null>(null);
  const [focus, setFocus] = useState<Point>();
  const [reply, setReply] = useState<Reply | null>(null);
  const [draft, setDraft] = useState("");
  const [connection, setConnection] = useState<Connection>({ provider: "demo" });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [visible, setVisible] = useState(false);
  const voice = useVoice();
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

  function display(annotations: Annotation[]) {
    // A new capture must wait for any preceding show/hide before it hides the windows.
    drawing.current = drawing.current
      .then(() => native.draw(annotations))
      .then(() => setVisible(annotations.length > 0))
      .catch(() => {
        setError("Can’t update the screen overlay. You can still use the preview.");
      });
    return drawing.current;
  }

  async function resize(next: boolean) {
    try {
      await native.setOpen(next);
      if (!next) {
        voice.stop();
        setModal(null);
      }
      setOpen(next);
    } catch {
      setError("Couldn’t resize the window. Try opening Screen Buddy again.");
    }
  }

  async function capture() {
    if (capturing.current || modal) return;
    capturing.current = true;
    setBusy(true);
    cancel();
    voice.stop();
    setError("");
    setReply(null);
    setPicture(null);
    setFocus(undefined);
    setDraft("");
    try {
      await display([]);
      const still = await native.capture();
      setPicture(still);
    } catch (failure) {
      setError(typeof failure === "string" ? failure : "Couldn’t capture your screen. Try again.");
    } finally {
      if (!open) await resize(true);
      setBusy(false);
      capturing.current = false;
    }
  }

  const onShortcut = useEffectEvent(() => void capture());
  useEffect(() => {
    void native
      .shortcutAvailable()
      .then(setShortcut)
      .catch(() => setShortcut(false));
    const unsubscribe = native.subscribe(
      "capture-requested",
      () => onShortcut(),
      () => setShortcut(false),
    );
    return () => {
      unsubscribe();
      job.current?.abort();
    };
  }, []);

  function clear() {
    cancel();
    voice.stop();
    setError("");
    setReply(null);
    setPicture(null);
    setDraft("");
    setFocus(undefined);
    void display([]);
  }

  function mark(point: Point) {
    setFocus(point);
    setReply(null);
    setError("");
    voice.stop();
    void display([]);
  }

  function save(next: Connection) {
    cancel();
    voice.stop();
    setModal(null);
    setError("");
    setConnection(next);
  }

  async function ask(question: string) {
    if (!picture || capturing.current) return;
    cancel();
    voice.stop();
    setError("");
    const request = new AbortController();
    job.current = request;
    setPending(true);
    try {
      const explanation = await native.answer(
        question,
        picture.url,
        focus,
        connection,
        request.signal,
      );
      if (request.signal.aborted) return;
      setReply({ question, explanation, mode: connection.provider });
      setDraft("");
      await display(explanation.annotations.filter((item) => item.type !== "model3d"));
    } catch (failure) {
      if (!request.signal.aborted)
        setError(
          failure instanceof ProviderError
            ? failure.message
            : "Buddy couldn’t explain this screen. Try again.",
        );
    } finally {
      if (job.current === request) {
        job.current = null;
        setPending(false);
      }
    }
  }

  return {
    open,
    resize,
    modal,
    setModal,
    shortcut,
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
    visible,
    display,
    connection,
    save,
    voice,
    marks,
    model,
    ask,
    cancel,
  };
}

export type Companion = ReturnType<typeof useCompanion>;
