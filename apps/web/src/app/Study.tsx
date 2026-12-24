"use client";

import { useRef, useState } from "react";
import {
  Box,
  ChevronDown,
  CodeXml,
  CornerDownRight,
  Globe2,
  ImageUp,
  LoaderCircle,
  MonitorUp,
  PanelsTopLeft,
  Pi,
  Settings2,
  Square,
} from "lucide-react";
import { lessons, sampleIds } from "@screen-buddy/annotations/demo";
import {
  AnnotationNotes,
  Buddy,
  Dialog,
  ModelDialog,
  providerNames,
  Question,
  ReadButton,
  Settings,
} from "@screen-buddy/ui";
import { Screen } from "./Screen";
import { useStudy, type StudyState } from "./useStudy";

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
          <button
            type="button"
            className="sb-primary stop-share"
            onClick={() => choose({ kind: "sample", id: "science" })}
          >
            <Square size={14} fill="currentColor" />
            Stop sharing
          </button>
        ) : (
          <button type="button" className="sb-primary" disabled={busy} onClick={share}>
            <MonitorUp size={18} />
            Share screen
          </button>
        )}
      </div>
    </div>
  );
}

function Prompt({ study, settings }: { study: StudyState; settings: () => void }) {
  const { source, connection } = study;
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
      {connection.provider === "demo" ? (
        <p>
          Demo mode can’t read this image.{" "}
          <button className="text-link" onClick={settings}>
            Choose an AI provider
          </button>{" "}
          to explain it, or tap a spot and ask Buddy to mark it.
        </p>
      ) : (
        <p>
          Send your question and this image to {providerNames[connection.provider]}. Check for
          private details first.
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
  const { source, connection, reply, voice, draft, setDraft, ask, cancel, pending, error } = study;
  const model = reply?.explanation.annotations.find((mark) => mark.type === "model3d");
  const lesson = source.kind === "sample" ? lessons[source.id] : null;
  const suggested =
    lesson && (reply?.question === lesson.followUp ? lesson.question : lesson.followUp);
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
          aria-label={`Buddy settings, ${connection.provider === "demo" ? "Demo mode" : providerNames[connection.provider]}`}
          title="Buddy settings"
          onClick={settings}
        >
          <Settings2 size={15} />
          {connection.provider === "demo" ? "Demo mode" : providerNames[connection.provider]}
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
            <ReadButton text={reply.explanation.answer} voice={voice} />
          </div>
        )}
      </div>
      {error && (
        <p role="alert" className="study-error">
          {error}
        </p>
      )}
      {suggested && !pending && !error && connection.provider === "demo" && (
        <button type="button" className="suggestion" onClick={() => ask(suggested)}>
          <CornerDownRight size={15} />
          {suggested}
        </button>
      )}
      {connection.provider !== "demo" && !pending && (
        <p className="send-note">
          {reply?.mode === "demo" ? "Sample answer. " : ""}Sending shares one image with{" "}
          {providerNames[connection.provider]}.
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

export function Study() {
  const study = useStudy();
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
      {panel === "settings" && (
        <Settings
          connection={study.connection}
          close={close}
          save={(connection) => {
            study.save(connection);
            close();
          }}
        />
      )}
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
