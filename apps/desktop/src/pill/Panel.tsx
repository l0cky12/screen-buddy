import {
  AppWindow,
  Box,
  Camera,
  ChevronDown,
  Eye,
  EyeOff,
  LoaderCircle,
  MessageCircle,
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
  Question,
  ReadButton,
  SpotPicker,
} from "@screen-buddy/ui";
import { DesktopSettings, modeName } from "../DesktopSettings";
import { quit } from "../native";
import { ShortcutHint } from "../ShortcutHint";
import { useCompanion, type Companion } from "./useCompanion";

function Pill({ buddy }: { buddy: Companion }) {
  const { open, busy, resize, capture, clear, desktop } = buddy;
  const marked = desktop.marks && !open;
  return (
    <header data-tauri-drag-region className="pill">
      <div data-tauri-drag-region className="grip" title="Drag to move">
        <Buddy size={31} />
        {!marked && <span>{open ? "Screen Buddy" : "Buddy"}</span>}
      </div>
      {marked ? (
        <>
          <button
            className="pill-action"
            onClick={() => buddy.display([])}
            title="Hide marks (Esc)"
          >
            <EyeOff size={16} /> Hide marks
          </button>
          <button className="pill-button" onClick={clear} title="Discard screenshot and marks">
            Clear
          </button>
        </>
      ) : (
        <button
          className="pill-action"
          disabled={busy}
          onClick={capture}
          title={"Capture this screen" + (desktop.shortcut ? " (Ctrl+Shift+Space)" : "")}
        >
          {busy ? <LoaderCircle size={16} /> : <Camera size={16} />}
          {busy ? "Wait…" : buddy.picture ? "Retake" : "Capture"}
        </button>
      )}
      <button
        className="pill-button"
        disabled={busy}
        onClick={() => resize(!open)}
        title={open ? "Close panel" : "Ask about your screen"}
        aria-expanded={open}
      >
        {open ? <ChevronDown size={16} /> : <MessageCircle size={15} />}
        {open ? "Close" : "Ask"}
      </button>
      {!open && (
        <button
          className="sb-icon-button"
          disabled={busy}
          onClick={buddy.openSettings}
          aria-label="Buddy settings"
          title="Buddy settings"
        >
          <Settings2 size={17} />
        </button>
      )}
      <button
        className="sb-icon-button"
        disabled={busy}
        onClick={buddy.openMain}
        aria-label="Open Buddy window"
        title="Open Buddy window"
      >
        <AppWindow size={17} />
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
  const { picture, mark, focus, reply, marks, pending, desktop } = buddy;
  if (!picture) return null;
  const canMark = desktop.provider === "demo" && !pending;
  return (
    <div className="preview">
      <div
        className="snapshot"
        style={{
          width: Math.min(360, (picture.width / picture.height) * 174),
          aspectRatio: picture.width / picture.height,
        }}
      >
        <img src={picture.url} alt="Captured screen" draggable={false} />
        {canMark && <SpotPicker point={focus} preview={!reply} mark={mark} />}
        {marks.length > 0 && <Overlay annotations={marks} key={reply?.question} />}
      </div>
    </div>
  );
}

function Explanation({ buddy }: { buddy: Companion }) {
  const { busy, picture, reply, desktop, pending, focus } = buddy;
  if (busy) return <p role="status">Capturing your screen…</p>;
  if (!picture)
    return (
      <div className="intro">
        <Scan size={34} />
        <h1>What are you working on?</h1>
        <p>
          Capture the screen your pointer is on, then ask a question. You can check the image before
          you send it.
        </p>
        <button className="sb-primary" onClick={buddy.capture}>
          <Camera size={17} /> Capture screen
        </button>
        <p>
          <ShortcutHint available={desktop.shortcut} />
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
      {desktop.provider === "demo" ? (
        <>
          <p>Demo mode can mark a spot or show a model. Choose an AI provider to read the image.</p>
          <div className="tools">
            <button
              className="model"
              onClick={() => buddy.ask(focus ? "Mark this spot" : "Mark the center")}
            >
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
  const { open, modal, setModal, marks, model, display, picture, desktop } = buddy;
  const visible = desktop.marks;
  const close = () => setModal(null);
  const mode = modeName(desktop.provider);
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
                {desktop.provider === "demo"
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
                autoFocus
              />
            </div>
          )}
        </>
      )}
      {modal === "settings" && (
        <DesktopSettings desktop={desktop} interrupt={buddy.interrupt} close={close} />
      )}
      {modal === "model" && model && (
        <ModelDialog card={model} demo={buddy.reply?.mode === "demo"} close={close} />
      )}
    </main>
  );
}
