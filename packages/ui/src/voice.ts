"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Hears one phrase. Resolves with the text, or an empty string if listening was stopped.
 * Rejects with an `Error` whose message can be shown to a person.
 */
export type Listen = (signal: AbortSignal) => Promise<string>;

function recognitionIssue(error: string) {
  switch (error) {
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone access is blocked. Allow it or type your question.";
    case "audio-capture":
      return "No microphone is available. You can type instead.";
    case "network":
      return "Voice input needs a connection in this browser. You can type instead.";
    case "no-speech":
      return "I didn’t hear anything. Try again or type your question.";
    default:
      return "Voice input stopped. Try again or type your question.";
  }
}

const listenInBrowser: Listen = (signal) =>
  new Promise((resolve, reject) => {
    const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
    if (!Recognition) {
      reject(new Error("Voice input isn’t available in this browser. You can type instead."));
      return;
    }
    try {
      const mic = new Recognition();
      mic.lang = navigator.language;
      mic.continuous = false;
      mic.interimResults = false;
      mic.onresult = (event) => resolve(event.results[0]?.[0]?.transcript ?? "");
      mic.onerror = (event) => reject(new Error(recognitionIssue(event.error)));
      mic.onend = () => resolve("");
      signal.addEventListener("abort", () => mic.abort(), { once: true });
      mic.start();
    } catch {
      reject(
        new Error("The microphone couldn’t start. Check your browser permissions or type instead."),
      );
    }
  });

export function useVoice(listen: Listen = listenInBrowser) {
  const hearing = useRef<AbortController | null>(null);
  const speaking = useRef<SpeechSynthesisUtterance | null>(null);
  const [state, setState] = useState<"reading" | "listening" | "idle">("idle");
  const [error, setError] = useState("");

  const stop = useCallback(() => {
    const mic = hearing.current;
    const voice = speaking.current;
    hearing.current = null;
    speaking.current = null;
    mic?.abort();
    if (voice) window.speechSynthesis.cancel();
    setState("idle");
    setError("");
  }, []);

  useEffect(() => stop, [stop]);

  function dictate(onText: (text: string) => void) {
    stop();
    if (state === "listening") return;
    const mic = new AbortController();
    hearing.current = mic;
    setState("listening");
    listen(mic.signal)
      .then((text) => {
        if (hearing.current === mic && text.trim()) onText(text.trim());
      })
      .catch((issue: unknown) => {
        if (hearing.current === mic)
          setError(issue instanceof Error ? issue.message : recognitionIssue(""));
      })
      .finally(() => {
        if (hearing.current !== mic) return;
        hearing.current = null;
        setState("idle");
      });
  }

  function read(text: string) {
    stop();
    if (state === "reading") return;
    if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
      setError("Read-aloud isn’t available on this device.");
      return;
    }
    try {
      const speech = new SpeechSynthesisUtterance(text);
      speaking.current = speech;
      speech.lang = document.documentElement.lang || navigator.language;
      speech.onend = () => {
        if (speaking.current !== speech) return;
        speaking.current = null;
        setState("idle");
      };
      speech.onerror = () => {
        if (speaking.current !== speech) return;
        speaking.current = null;
        setError("Your device couldn’t read this aloud. Check that a speech voice is installed.");
        setState("idle");
      };
      setState("reading");
      window.speechSynthesis.speak(speech);
    } catch {
      speaking.current = null;
      setState("idle");
      setError("Your device couldn’t read this aloud.");
    }
  }
  return { state, error, stop, read, dictate };
}

export type Voice = ReturnType<typeof useVoice>;
