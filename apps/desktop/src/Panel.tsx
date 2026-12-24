import {
  Box,
  Camera,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  LoaderCircle,
  Power,
  Scan,
  Settings2,
  Trash2,
} from "lucide-react";
import {
  AnnotationNotes,
  Buddy,
  ModelDialog,
  Overlay,
  providerNames,
  Question,
  ReadButton,
  Settings,
} from "@screen-buddy/ui";
import { useCompanion, type Companion } from "./useCompanion";
import { quit } from "./native";

function Pill({ buddy }: { buddy: Companion }) {
  const { open, visible, busy, resize, capture, display } = buddy;
  const toggle = open ? "Collapse panel" : "Open panel";
  return (
    <header data-tauri-drag-region className="pill">
      <div data-tauri-drag-region className="grip" title="Drag to move">
        <Buddy size={31} />
        <span>{open ? "Screen Buddy" : "Buddy"}</span>
      </div>
      {!open && visible ? (
        <button className="pill-action" onClick={() => display([])}>
          <EyeOff size={16} /> Hide
        </button>
      ) : (
        <button
          className="pill-action"
          disabled={busy}
          onClick={capture}
          title={
            buddy.shortcut ? "Capture primary screen (Ctrl+Shift+Space)" : "Capture primary screen"
          }
        >
          {busy ? <LoaderCircle size={16} /> : <Camera size={16} />}
          {busy ? "Wait…" : buddy.picture ? "Retake" : "Capture"}
        </button>
      )}
      <button
        className="sb-icon-button"
        disabled={busy}
        onClick={() => resize(!open)}
        aria-label={toggle}
        title={toggle}
        aria-expanded={open}
      >
        {open ? <ChevronUp size={19} /> : <ChevronDown size={19} />}
      </button>
      <button
        className="sb-icon-button quit"
        onClick={quit}
        aria-label="Quit Screen Buddy"
        title="Quit Screen Buddy"
      >
        <Power size={17} />
      </button>
    </header>
  );
}

function Preview({ buddy }: { buddy: Companion }) {
  const { picture, mark, focus, reply, marks, pending, connection } = buddy;
  if (!picture) return null;
  const canMark = connection.provider === "demo" && !pending;
  return (
    <div className="preview">
      <div
        className="snapshot"
        style={{
          width: Math.min(360, (picture.width / picture.height) * 174),
          aspectRatio: picture.width / picture.height,
        }}
      >
        <img src={picture.url} alt="Captured primary screen" draggable={false} />
        {canMark && (
          <button
            className="pick"
            aria-label="Mark a spot on this screenshot"
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              mark(
                event.detail
                  ? {
                      x: (event.clientX - rect.x) / rect.width,
                      y: (event.clientY - rect.y) / rect.height,
                    }
                  : { x: 0.5, y: 0.5 },
              );
            }}
          />
        )}
        {canMark && focus && !reply && (
          <span
            className="picked"
            style={{ left: focus.x * 100 + "%", top: focus.y * 100 + "%" }}
          />
        )}
        {marks.length > 0 && <Overlay annotations={marks} key={reply?.question} />}
      </div>
    </div>
  );
}

function Explanation({ buddy }: { buddy: Companion }) {
  const { busy, picture, reply, connection, pending, shortcut, focus } = buddy;
  if (busy) return <p role="status">Capturing the primary screen…</p>;
  if (!picture)
    return (
      <div className="intro">
        <Scan size={34} />
        <h1>What are you working on?</h1>
        <p>
          Capture your primary screen to ask a question. You can check the image before you send it.
        </p>
        <button className="sb-primary" onClick={buddy.capture}>
          <Camera size={17} /> Capture screen
        </button>
        <p>
          {shortcut ? (
            <>
              or press <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Space</kbd>
            </>
          ) : (
            "The shortcut is unavailable. Use Capture instead."
          )}
        </p>
      </div>
    );
  if (pending) return <p role="status">Looking at your screen…</p>;
  if (reply)
    return (
      <>
        <h1>{reply.question}</h1>
        <p>{reply.explanation.answer}</p>
        <AnnotationNotes annotations={reply.explanation.annotations} />
        <div className="tools">
          {buddy.model && (
            <button className="model" onClick={() => buddy.setModal("model")}>
              <Box size={16} />
              View in 3D
            </button>
          )}
          <ReadButton voice={buddy.voice} text={reply.explanation.answer} />
        </div>
      </>
    );
  return (
    <>
      <h1>{focus ? "Spot selected" : "Ask about this screen"}</h1>
      {connection.provider === "demo" ? (
        <>
          <p>Demo mode can mark a spot or show a model. Choose an AI provider to read the image.</p>
          <div className="tools">
            <button className="model" onClick={() => buddy.ask("Mark this spot")}>
              Mark {focus ? "this spot" : "the center"}
            </button>
            <button className="model" onClick={() => buddy.ask("Show me a cube")}>
              <Box size={16} />
              Try a cube
            </button>
          </div>
        </>
      ) : (
        <p>Check the preview for private details. Retake the screenshot if your screen changes.</p>
      )}
    </>
  );
}

export function Panel() {
  const buddy = useCompanion();
  const { open, modal, setModal, visible, marks, model, display, picture, connection } = buddy;
  const close = () => setModal(null);
  const mode = connection.provider === "demo" ? "Demo mode" : providerNames[connection.provider];
  return (
    <main
      className="companion"
      data-open={open}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || modal || buddy.busy) return;
        if (buddy.pending) buddy.cancel();
        else if (visible) void display([]);
        else if (open) void buddy.resize(false);
      }}
    >
      <Pill buddy={buddy} />
      {open && (
        <>
          <div className="bar">
            <button onClick={() => setModal("settings")} aria-label={"Buddy settings, " + mode}>
              <Settings2 size={16} />
              {mode}
            </button>
            {marks.length > 0 && (
              <button onClick={() => display(visible ? [] : marks)}>
                {visible ? <EyeOff size={15} /> : <Eye size={15} />}
                {visible ? "Hide marks" : "Show marks"}
              </button>
            )}
            {picture && (
              <button title="Discard screenshot and marks" onClick={buddy.clear}>
                <Trash2 size={15} /> Clear
              </button>
            )}
          </div>
          <section className="study" aria-label="Screen explanation">
            <Preview buddy={buddy} />
            <div aria-live="polite" aria-atomic="true">
              <Explanation buddy={buddy} />
            </div>
            {buddy.error && (
              <p className="error" role="alert">
                {buddy.error}
              </p>
            )}
          </section>
          {picture && (
            <div className="ask">
              <p>
                {connection.provider === "demo"
                  ? "Demo mode keeps your image on this device."
                  : "Sending shares this image with " + mode + "."}
              </p>
              <Question
                voice={buddy.voice}
                value={buddy.draft}
                change={buddy.setDraft}
                pending={buddy.pending}
                ask={buddy.ask}
                cancel={buddy.cancel}
              />
            </div>
          )}
        </>
      )}
      {modal === "settings" && (
        <Settings desktop connection={connection} save={buddy.save} close={close} />
      )}
      {modal === "model" && model && (
        <ModelDialog card={model} demo={buddy.reply?.mode === "demo"} close={close} />
      )}
    </main>
  );
}
