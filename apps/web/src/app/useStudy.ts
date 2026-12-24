"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  explanationSchema,
  type Explanation,
  type Point,
  type Mode,
} from "@screen-buddy/annotations";
import { explainDemo, lessons, type SampleId } from "@screen-buddy/annotations/demo";
import {
  loadStill,
  takeStill,
  uploadStill,
  useVoice,
  type Connection,
  type Still,
} from "@screen-buddy/ui";

export type Picture = { kind: "sample"; id: SampleId } | ({ kind: "image"; name: string } & Still);
export type Source = Picture | { kind: "live"; stream: MediaStream };
type Reply = { question: string; explanation: Explanation; mode: Mode };

export function imageUrl(source: Picture) {
  return source.kind === "sample" ? `/samples/${source.id}.webp` : source.url;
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

function hostError(status: number) {
  if (status === 413) return "This image is too large for the server. Try a smaller screenshot.";
  if (status === 408 || status === 504)
    return "The server took too long to reply. Please try again.";
  if (status === 429) return "The server is busy. Please try again in a minute.";
  return "Buddy couldn’t answer that. Please try again.";
}

async function explainRemote(
  connection: Exclude<Connection, { provider: "demo" }>,
  picture: Picture,
  question: string,
  signal: AbortSignal,
): Promise<Explanation> {
  const image = picture.kind === "sample" ? (await loadStill(imageUrl(picture))).url : picture.url;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (connection.apiKey) headers.Authorization = "Bearer " + connection.apiKey;
  const response = await fetch("/api/explain", {
    method: "POST",
    headers,
    redirect: "error",
    signal,
    body: JSON.stringify({ provider: connection.provider, question, image }),
  });
  // The hosting platform may return an HTML or plain-text error before the
  // route runs. Never insert its response body into the explanation panel.
  const body: unknown = response.headers.get("content-type")?.includes("application/json")
    ? await response.json().catch(() => null)
    : null;
  if (!response.ok)
    throw new Error(
      body && typeof body === "object" && "error" in body && typeof body.error === "string"
        ? body.error
        : hostError(response.status),
    );
  const result = explanationSchema.safeParse(body);
  if (!result.success) throw new Error("The answer was incomplete. Please try again.");
  return result.data;
}

export function useStudy() {
  const [source, setSource] = useState<Source>(initial);
  const [reply, setReply] = useState<Reply | null>(() => preview(initial.id));
  const [draft, setDraft] = useState("");
  const [connection, setConnection] = useState<Connection>({ provider: "demo" });
  const [hidden, setHidden] = useState(false);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [focus, setFocus] = useState<Point>();
  const job = useRef<AbortController | null>(null);
  const sourceJob = useRef(0);
  const lastLesson = useRef<SampleId>(initial.id);
  const video = useRef<HTMLVideoElement>(null);
  const voice = useVoice();
  const stopVoice = voice.stop;
  useEffect(() => {
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
      // Private browsing and restrictive storage policies can block registration.
      void navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }, []);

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
    (next: Source) => {
      sourceJob.current++;
      cancel();
      stopVoice();
      setBusy(false);
      if (next.kind === "sample") lastLesson.current = next.id;
      setSource(next);
      setReply(next.kind === "sample" ? preview(next.id) : null);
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

  const upload = useCallback(
    async (file: File) => {
      const current = ++sourceJob.current;
      setBusy(true);
      try {
        const still = await uploadStill(file);
        if (current === sourceJob.current)
          choose({ kind: "image", name: "Uploaded screenshot", ...still });
      } catch (e) {
        if (current === sourceJob.current) {
          setError(e instanceof Error ? e.message : "Choose another screenshot.");
          setBusy(false);
        }
      }
    },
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

  function capture(): Picture | null {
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
    const picture = source.kind === "live" ? capture() : source;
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
        connection.provider === "demo"
          ? explainDemo(question, picture.kind === "sample" ? picture.id : undefined, focus)
          : await explainRemote(connection, picture, question, request.signal);
      if (request.signal.aborted) return;
      setReply({ question, explanation, mode: connection.provider });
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

  function save(next: Connection) {
    cancel();
    stopVoice();
    setError("");
    setConnection(next);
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
    reply,
    draft,
    setDraft,
    connection,
    save,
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
    capture,
    upload,
    ask,
  };
}

export type StudyState = ReturnType<typeof useStudy>;
