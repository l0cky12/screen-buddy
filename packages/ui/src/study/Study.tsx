"use client";

import { useRef, useState, type ReactNode } from "react";
import {
  Box,
  Camera,
  ChevronDown,
  CodeXml,
  CornerDownRight,
  Globe2,
  ImageUp,
  LoaderCircle,
  MonitorUp,
  PanelsTopLeft,
  PencilLine,
  Pi,
  Settings2,
  Square,
} from "lucide-react";
import { lessons, nextDemoQuestion, sampleIds } from "@screen-buddy/annotations/demo";
import { Buddy } from "../Buddy";
import { Dialog } from "../Dialog";
import { ModelDialog } from "../ModelViewer";
import { AnnotationNotes } from "../Overlay";
import { Question, ReadButton } from "../Question";
import { providerNames } from "../Settings";
import { Screen } from "./Screen";
import type { StudyState } from "./useStudy";

const icons = { science: Globe2, math: Pi, code: CodeXml, workflow: PanelsTopLeft };

function Toolbar({ study }: { study: StudyState }) {
  const { source, choose, busy, share, upload } = study;
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="study-toolbar">
      <div className="examples" role="group" aria-label="Sample lessons">
        {sampleIds.map((id) => {
          const Icon = icons[id];
          return (
            <button
              type="button"
              key={id}
              aria-pressed={source.kind === "sample" && source.id === id}
              onClick={() => choose({ kind: "sample", id })}
            >
              <Icon size={18} />
              {lessons[id].label}
            </button>
          );
        })}
      </div>
      <div className="sources">
        <input
          type="file"
          ref={input}
          accept="image/png,image/jpeg,image/webp"
          aria-label="Choose screenshot"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void upload(file);
          }}
        />
        <button
          type="button"
          className="sb-secondary"
          disabled={busy}
          onClick={() => input.current?.click()}
        >
          <ImageUp size={17} />
          <span>
            Upload<span className="image-word"> image</span>
          </span>
        </button>
        {source.kind === "live" ? (
          <button type="button" className="sb-primary stop-share" onClick={study.discard}>
            <Square size={14} fill="currentColor" />
            Stop sharing
          </button>
        ) : (
          <button type="button" className="sb-primary" disabled={busy} onClick={share}>
            {study.native ? <Camera size={18} /> : <MonitorUp size={18} />}
            {study.native ? "Capture screen" : "Share screen"}
          </button>
        )}
      </div>
    </div>
  );
}

function Prompt({ study, settings }: { study: StudyState; settings: () => void }) {
  const { source, provider } = study;
  if (source.kind === "live")
    return (
      <>
        <h2>Your screen is live</h2>
        <p>
          Choose Capture frame or ask a question to freeze this view and stop sharing. Only that
          frame can go to a provider.
        </p>
      </>
    );
  return (
    <>
      <h2>What’s on your mind?</h2>
      {provider === "demo" ? (
        <p>
          Demo mode can’t read this image.{" "}
          <button className="text-link" onClick={settings}>
            Choose an AI provider
          </button>{" "}
          to explain it, or tap a spot and ask Buddy to mark it.
        </p>
      ) : (
        <p>
          Send your question and this image to {providerNames[provider]}. Check for private details
          first.
        </p>
      )}
    </>
  );
}

function ReplyPanel({
  study,
  settings,
  showModel,
}: {
  study: StudyState;
  settings: () => void;
  showModel: () => void;
}) {
  const { source, provider, reply, voice, draft, setDraft, ask, cancel, pending, error } = study;
  const model = reply?.explanation.annotations.find((mark) => mark.type === "model3d");
  const drawable =
    source.kind === "image" &&
    source.show &&
    reply?.explanation.annotations.some((mark) => mark.type !== "model3d");
  const suggested =
    source.kind === "sample"
      ? nextDemoQuestion(source.id, reply?.question ?? "")
      : source.kind === "image" && !reply && (study.focus ? "Mark this spot" : "Mark the center");
  return (
    <section className="reply" aria-label="Buddy’s explanation">
      <div className="reply-top">
        <div className="buddy-name">
          <Buddy size={34} />
          Buddy
        </div>
        <button
          type="button"
          className="settings-button"
          aria-label={`Buddy settings, ${provider === "demo" ? "Demo mode" : providerNames[provider]}`}
          title="Buddy settings"
          onClick={settings}
        >
          <Settings2 size={15} />
          {provider === "demo" ? "Demo mode" : providerNames[provider]}
          <ChevronDown size={14} />
        </button>
      </div>
      <div className="reply-main">
        <div aria-live="polite" aria-atomic="true" className="reply-text">
          {pending ? (
            <>
              <h2>{pending}</h2>
              <p className="pending">
                <LoaderCircle size={18} />
                Looking at your screen…
              </p>
            </>
          ) : reply ? (
            <>
              <h2>{reply.question}</h2>
              <p className="answer">{reply.explanation.answer}</p>
              {(reply.mode !== "demo" || source.kind === "image") && (
                <AnnotationNotes annotations={reply.explanation.annotations} />
              )}
            </>
          ) : (
            <Prompt study={study} settings={settings} />
          )}
        </div>
        {reply && !pending && (
          <div className="response-actions">
            {model && (
              <button type="button" className="model-button" onClick={showModel}>
                <Box size={17} />
                View in 3D
              </button>
            )}
            {drawable && (
              <button
                type="button"
                className="model-button"
                onClick={study.showOnScreen}
                title="Draw these marks over the app you captured"
              >
                <PencilLine size={17} />
                Show on screen
              </button>
            )}
            <ReadButton text={reply.explanation.answer} voice={voice} />
          </div>
        )}
      </div>
      {error && (
        <p role="alert" className="study-error">
          {error}
        </p>
      )}
      {suggested && !pending && !error && provider === "demo" && (
        <button type="button" className="suggestion" onClick={() => ask(suggested)}>
          <CornerDownRight size={15} />
          {suggested}
        </button>
      )}
      {provider !== "demo" && !pending && (
        <p className="send-note">
          {reply?.mode === "demo" ? "Sample answer. " : ""}Sending shares one image with{" "}
          {providerNames[provider]}.
        </p>
      )}
      <Question
        voice={voice}
        value={draft}
        change={setDraft}
        pending={Boolean(pending)}
        ask={ask}
        cancel={cancel}
        placeholder={reply ? "Ask a follow-up…" : "Ask a question…"}
      />
    </section>
  );
}

type Panel = "settings" | "zoom" | "model" | null;

export function Study({
  study,
  settings,
}: {
  study: StudyState;
  settings: (close: () => void) => ReactNode;
}) {
  const [panel, setPanel] = useState<Panel>(null);
  const model = study.reply?.explanation.annotations.find((mark) => mark.type === "model3d");
  const [dragging, setDragging] = useState(false);
  const title = study.source.kind === "sample" ? lessons[study.source.id].title : "Your screenshot";
  const close = () => setPanel(null);
  return (
    <section className="study-wrap" id="study" tabIndex={-1} aria-label="Interactive study area">
      <div
        className="study"
        data-dragging={dragging}
        onDragOver={(event) => {
          if (panel || !event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          const file = event.dataTransfer.files[0];
          if (!panel && file) void study.upload(file);
        }}
      >
        <Toolbar study={study} />
        <div className="workspace">
          <Screen study={study} expand={() => setPanel("zoom")} />
          <ReplyPanel
            study={study}
            settings={() => setPanel("settings")}
            showModel={() => setPanel("model")}
          />
        </div>
        {dragging && (
          <div className="drop-area">
            <ImageUp size={42} />
            Drop your screenshot here
          </div>
        )}
      </div>
      {panel === "settings" && settings(close)}
      {panel === "zoom" && (
        <Dialog wide title={title} close={close}>
          <Screen study={study} />
        </Dialog>
      )}
      {panel === "model" && model && (
        <ModelDialog card={model} demo={study.reply?.mode === "demo"} close={close} />
      )}
    </section>
  );
}
