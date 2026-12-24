"use client";

import { ArrowUp, Mic, MicOff, Square, Volume2 } from "lucide-react";
import { useRef } from "react";
import { MAX_QUESTION_CHARS } from "@screen-buddy/annotations";
import type { Voice } from "./voice";

export function ReadButton({ text, voice }: { text: string; voice: Voice }) {
  const active = voice.state === "reading";
  return (
    <button
      type="button"
      className="sb-read"
      onClick={() => voice.read(text)}
      aria-pressed={active}
    >
      {active ? <Square size={14} fill="currentColor" /> : <Volume2 size={17} />}
      {active ? "Stop reading" : "Read aloud"}
    </button>
  );
}

interface QuestionProps {
  value: string;
  change: (value: string) => void;
  voice: Voice;
  ask: (question: string) => void;
  cancel: () => void;
  pending: boolean;
  placeholder?: string;
  autoFocus?: boolean;
}

export function Question({
  value,
  change,
  voice,
  ask,
  cancel,
  pending,
  placeholder = "Ask about this screen…",
  autoFocus = false,
}: QuestionProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const listening = voice.state === "listening";
  const micLabel = listening ? "Stop listening" : "Ask by voice";
  function submit() {
    if (!pending && value.trim()) ask(value.trim());
  }
  return (
    <form
      className="sb-question"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="sb-composer" data-listening={listening}>
        <textarea
          aria-label="Your question"
          autoComplete="off"
          autoFocus={autoFocus}
          value={value}
          ref={ref}
          placeholder={listening ? "Listening…" : placeholder}
          rows={1}
          maxLength={MAX_QUESTION_CHARS}
          readOnly={pending}
          onChange={(event) => change(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit();
            }
          }}
        />
        <button
          type="button"
          title={micLabel}
          className="sb-mic"
          aria-label={micLabel}
          aria-pressed={listening}
          disabled={pending}
          onClick={() =>
            voice.dictate((text) => {
              change(
                [ref.current?.value.trim(), text]
                  .filter(Boolean)
                  .join(" ")
                  .slice(0, MAX_QUESTION_CHARS),
              );
              ref.current?.focus();
            })
          }
        >
          {listening ? <MicOff size={19} /> : <Mic size={19} />}
        </button>
        {pending ? (
          <button
            type="button"
            className="sb-send"
            title="Cancel request"
            aria-label="Cancel request"
            onClick={(event) => {
              // Cancelling turns this node back into a submit button during the click.
              event.preventDefault();
              cancel();
            }}
          >
            <Square size={13} fill="currentColor" />
          </button>
        ) : (
          <button
            type="submit"
            title="Send question"
            className="sb-send"
            aria-label="Send question"
            disabled={!value.trim()}
          >
            <ArrowUp size={20} strokeWidth={2.4} />
          </button>
        )}
      </div>
      <div role="status" className="sb-question-status">
        {voice.error ||
          (listening
            ? "Listening…"
            : value.length > MAX_QUESTION_CHARS - 80
              ? `${MAX_QUESTION_CHARS - value.length} characters left`
              : "")}
      </div>
    </form>
  );
}
