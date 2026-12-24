"use client";

import { useCallback, useEffect, useRef, useState } from "react";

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

export function useVoice() {
  const hearing = useRef<SpeechRecognition | null>(null);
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
    const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
    if (!Recognition) {
      setError("Voice input isn’t available in this browser. You can type instead.");
      return;
    }
    try {
      const mic = new Recognition();
      hearing.current = mic;
      mic.lang = navigator.language;
      mic.continuous = false;
      mic.interimResults = false;
      mic.onresult = (event) => {
        if (hearing.current !== mic) return;
        const text = event.results[0]?.[0]?.transcript?.trim();
        if (text) onText(text);
      };
      mic.onerror = (event) => {
        if (hearing.current !== mic) return;
        setError(recognitionIssue(event.error));
        hearing.current = null;
        setState("idle");
      };
      mic.onend = () => {
        if (hearing.current === mic) {
          hearing.current = null;
          setState("idle");
        }
      };
      mic.start();
      setState("listening");
    } catch {
      hearing.current = null;
      setError("The microphone couldn’t start. Check your browser permissions or type instead.");
    }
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
