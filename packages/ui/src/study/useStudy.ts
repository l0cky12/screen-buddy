"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  Annotation,
  ExplainRequest,
  Explanation,
  Mode,
  Point,
} from "@screen-buddy/annotations";
import { explainDemo, lessons, type SampleId } from "@screen-buddy/annotations/demo";
import { loadStill, takeStill, uploadStill, type Still } from "../image";
import { useVoice, type Listen } from "../voice";

/** A screenshot that knows how to draw marks back over the screen it came from. */
export type Capture = Still & { show?: (marks: Annotation[]) => Promise<void> };
export type Picture =
  { kind: "sample"; id: SampleId } | ({ kind: "image"; name: string } & Capture);
export type Source = Picture | { kind: "live"; stream: MediaStream };
export type Reply = { question: string; explanation: Explanation; mode: Mode };

/** What the website and the desktop app each do in their own way. */
export interface StudyHost {
  /** Who answers questions. This package answers in demo mode. */
  provider: Mode;
  sampleUrl: (id: SampleId) => string;
  /** Asks the provider. Rejects with an `Error` whose message can be shown to a person. */
  explain: (request: ExplainRequest, signal: AbortSignal) => Promise<Explanation>;
  /** Captures the screen natively. Without it, the browser's screen sharing is offered. */
  capture?: () => Promise<Capture>;
  /** Hears a question. Without it, the browser's speech recognition is used. */
  listen?: Listen;
}

function preview(id: SampleId): Reply {
  const { question, explanation } = lessons[id];
  return { question, explanation, mode: "demo" };
}

const initial = { kind: "sample", id: "science" } satisfies Picture;

function stopTracks(stream: MediaStream) {
  for (const track of stream.getTracks()) track.stop();
}

function sharingIssue(error: unknown) {
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError" || error.name === "AbortError")
      return "Sharing was cancelled or blocked. Try again or upload a screenshot.";
    if (error.name === "NotReadableError")
      return "This screen can’t be captured. Check screen recording permissions or share a different window.";
  }
  return "Couldn’t start screen sharing. Try another tab or upload a screenshot.";
}

export function useStudy(host: StudyHost) {
  const { provider } = host;
  const [source, setSource] = useState<Source>(initial);
  const [reply, setReply] = useState<Reply | null>(() => preview(initial.id));
  const [draft, setDraft] = useState("");
  const [hidden, setHidden] = useState(false);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [focus, setFocus] = useState<Point>();
  const job = useRef<AbortController | null>(null);
  const sourceJob = useRef(0);
  const lastLesson = useRef<SampleId>(initial.id);
  const video = useRef<HTMLVideoElement>(null);
  const voice = useVoice(host.listen);
  const stopVoice = voice.stop;

  const cancel = useCallback(() => {
    job.current?.abort();
    job.current = null;
    setPending("");
  }, []);

  useEffect(
    () => () => {
      job.current?.abort();
      sourceJob.current++;
    },
    [],
  );

  const choose = useCallback(
    (next: Source, answer?: Reply) => {
      sourceJob.current++;
      cancel();
      stopVoice();
      setBusy(false);
      if (next.kind === "sample") lastLesson.current = next.id;
      setSource(next);
      setReply(next.kind === "sample" ? preview(next.id) : (answer ?? null));
      setDraft("");
      setError("");
      setFocus(undefined);
      setHidden(false);
    },
    [cancel, stopVoice],
  );

  const discard = useCallback(() => {
    choose({ kind: "sample", id: lastLesson.current });
  }, [choose]);

  useEffect(() => {
    if (source.kind !== "live") return;
    const element = video.current!;
    element.srcObject = source.stream;
    const track = source.stream.getVideoTracks()[0];
    const ended = () => {
      discard();
      setError("Screen sharing ended. No frame was sent.");
    };
    // Firefox can end playback when the stream goes inactive without
    // dispatching another event on a stopped track.
    element.addEventListener("ended", ended);
    if (!track || track.readyState === "ended") ended();
    else track.addEventListener("ended", ended);
    return () => {
      element.removeEventListener("ended", ended);
      track?.removeEventListener("ended", ended);
      element.srcObject = null;
      stopTracks(source.stream);
    };
  }, [source, discard]);

  const load = useCallback(
    async (name: string, take: () => Promise<Capture>, fallback: string) => {
      const current = ++sourceJob.current;
      setBusy(true);
      try {
        const still = await take();
        if (current === sourceJob.current) choose({ kind: "image", name, ...still });
      } catch (e) {
        if (current === sourceJob.current) {
          setError(e instanceof Error ? e.message : fallback);
          setBusy(false);
        }
      }
    },
    [choose],
  );

  const upload = useCallback(
    (file: File) =>
      load("Uploaded screenshot", () => uploadStill(file), "Choose another screenshot."),
    [load],
  );

  /** Shows a screenshot, and its answer if there is one, that another window took. */
  const open = useCallback(
    (still: Capture, answer?: Reply) =>
      choose({ kind: "image", name: "Screen capture", ...still }, answer),
    [choose],
  );

  useEffect(() => {
    function paste(event: ClipboardEvent) {
      if (document.querySelector("dialog[open]")) return;
      const image = Array.from(event.clipboardData?.files ?? []).find((file) =>
        file.type.startsWith("image/"),
      );
      if (image) {
        event.preventDefault();
        void upload(image);
      }
    }
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  }, [upload]);

  async function share() {
    if (host.capture)
      return load("Screen capture", host.capture, "Couldn’t capture your screen. Try again.");
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setError(
        "Screen sharing needs a supported browser on HTTPS or localhost. You can upload a screenshot instead.",
      );
      return;
    }
    const current = ++sourceJob.current;
    setBusy(true);
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      if (current !== sourceJob.current) {
        stopTracks(stream);
        return;
      }
      choose({ kind: "live", stream });
    } catch (e) {
      if (current === sourceJob.current) {
        setError(sharingIssue(e));
        setBusy(false);
      }
    }
  }

  function freeze(): Picture | null {
    const element = video.current;
    if (!element || element.readyState < 2) {
      setError("Wait for your screen preview, then try again.");
      return null;
    }
    try {
      const still = takeStill(element, element.videoWidth, element.videoHeight);
      const picture: Picture = { kind: "image", name: "Screen capture", ...still };
      setSource(picture);
      setError("");
      return picture;
    } catch {
      setError("Couldn’t capture this frame. Try a different tab or upload a screenshot.");
      return null;
    }
  }

  async function ask(question: string) {
    const picture = source.kind === "live" ? freeze() : source;
    if (!picture) return;
    cancel();
    stopVoice();
    setError("");
    setHidden(false);
    const request = new AbortController();
    job.current = request;
    setPending(question);
    try {
      const explanation =
        provider === "demo"
          ? explainDemo(question, picture.kind === "sample" ? picture.id : undefined, focus)
          : await host.explain(
              {
                provider,
                question,
                image:
                  picture.kind === "sample"
                    ? (await loadStill(host.sampleUrl(picture.id))).url
                    : picture.url,
              },
              request.signal,
            );
      if (request.signal.aborted) return;
      setReply({ question, explanation, mode: provider });
      setDraft("");
    } catch (e) {
      if (request.signal.aborted) return;
      setError(
        e instanceof Error && !(e instanceof TypeError || e instanceof SyntaxError)
          ? e.message
          : "Couldn’t reach Buddy. Check your connection and try again.",
      );
    } finally {
      if (job.current === request) {
        setPending("");
        job.current = null;
      }
    }
  }

  /** Drops the current question, for example because the student switched provider. */
  function interrupt() {
    cancel();
    stopVoice();
    setError("");
  }

  async function showOnScreen() {
    if (source.kind !== "image" || !source.show || !reply) return;
    setError("");
    try {
      await source.show(reply.explanation.annotations.filter((mark) => mark.type !== "model3d"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t draw on your screen. Try again.");
    }
  }

  function mark(point: Point) {
    setError("");
    setFocus(point);
    setReply(null);
    setHidden(false);
    stopVoice();
  }

  return {
    source,
    pictureUrl:
      source.kind === "sample"
        ? host.sampleUrl(source.id)
        : source.kind === "image"
          ? source.url
          : "",
    native: Boolean(host.capture),
    reply,
    draft,
    setDraft,
    provider,
    interrupt,
    open,
    showOnScreen,
    hidden,
    setHidden,
    pending,
    error,
    busy,
    focus,
    mark,
    video,
    voice,
    cancel,
    choose,
    discard,
    share,
    freeze,
    upload,
    ask,
  };
}

export type StudyState = ReturnType<typeof useStudy>;
