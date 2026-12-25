import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, SquareDashedMousePointer } from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { AskRequest, Attachment } from "@screen-buddy/ai";
import {
  addCardsFromSource,
  addMark,
  deckForSource,
  describeAnchor,
  editMark,
  flashcardRequest,
  makeFlashcards,
  markQuestion,
  marksFor,
  newItemId,
  quotedText,
  removeMark,
  sourceAttachment,
} from "@screen-buddy/study";
import type { Anchor, ArtifactId, FileRef, Mark, Source, TopicId } from "@screen-buddy/workspace";
import type { WorkspaceStore } from "@screen-buddy/workspace/store";
import { cropToPng, rectBetween } from "./crop";
import { openPdf, renderPage } from "./pdf";
import type { ChatQuestion, StudyProps } from "./types";

type Point = { x: number; y: number };
type Rect = { x: number; y: number; width: number; height: number };

/** What the pointer is doing on the page. Only `mark` and `drag` draw; `name` asks for a note. */
type Drawing =
  | { mode: "view" }
  | { mode: "mark" }
  | { mode: "drag"; start: Point; end: Point }
  | { mode: "name"; anchor: Anchor };

type Props = StudyProps & { source: Source; onAsk: (question: ChatQuestion) => void };

const MIN_SIDE = 0.01;
const PAGE_WIDTH = 720;

const pct = (r: Rect) => ({
  left: `${r.x * 100}%`,
  top: `${r.y * 100}%`,
  width: `${r.width * 100}%`,
  height: `${r.height * 100}%`,
});

/** A PDF page or a picture with marks drawn over it, and a pointer to draw new ones. */
function Surface({
  marks,
  drawing,
  setDrawing,
  selected,
  onSelect,
  anchorFor,
  children,
}: {
  marks: { mark: Mark; rect: Rect; n: number }[];
  drawing: Drawing;
  setDrawing: (d: Drawing) => void;
  selected: string | null;
  onSelect: (id: string) => void;
  anchorFor: (rect: Rect) => Anchor;
  children: React.ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const at = (e: React.PointerEvent): Point => {
    const r = box.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };
  const drawingNow = drawing.mode === "mark" || drawing.mode === "drag";
  return (
    <div className="study-surface" ref={box} data-drawing={drawingNow || undefined}>
      {children}
      {marks.map(({ mark, rect, n }) => (
        <button
          key={mark.id}
          type="button"
          className="study-mark-box"
          style={pct(rect)}
          aria-pressed={selected === mark.id}
          aria-label={`Mark ${n}: ${mark.body}`}
          onClick={() => onSelect(mark.id)}
        >
          <span aria-hidden>{n}</span>
        </button>
      ))}
      {drawing.mode === "drag" && (
        <div
          className="study-mark-box study-mark-new"
          style={pct(rectBetween(drawing.start, drawing.end))}
        />
      )}
      {drawing.mode === "name" && drawing.anchor.kind !== "text" && (
        <div className="study-mark-box study-mark-new" style={pct(drawing.anchor.rect)} />
      )}
      {drawingNow && (
        <div
          className="study-draw-layer"
          data-testid="draw-layer"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setDrawing({ mode: "drag", start: at(e), end: at(e) });
          }}
          onPointerMove={(e) => drawing.mode === "drag" && setDrawing({ ...drawing, end: at(e) })}
          onPointerUp={(e) => {
            if (drawing.mode !== "drag") return;
            const rect = rectBetween(drawing.start, at(e));
            setDrawing(
              rect.width < MIN_SIDE || rect.height < MIN_SIDE
                ? { mode: "mark" }
                : { mode: "name", anchor: anchorFor(rect) },
            );
          }}
        />
      )}
    </div>
  );
}

function PdfPages({
  bytes,
  page,
  setPage,
  canvas,
  surface,
}: {
  bytes: Uint8Array;
  page: number;
  setPage: (n: number) => void;
  canvas: React.RefObject<HTMLCanvasElement | null>;
  surface: (content: React.ReactNode) => React.ReactNode;
}) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  useEffect(() => {
    let live = true;
    let opened: PDFDocumentProxy | undefined;
    openPdf(bytes).then(
      (d) => {
        opened = d;
        if (live) setDoc(d);
        else void d.loadingTask.destroy();
      },
      () => live && setStatus("failed"),
    );
    return () => {
      live = false;
      void opened?.loadingTask.destroy();
    };
  }, [bytes]);
  useEffect(() => {
    if (!doc || !canvas.current) return;
    let live = true;
    setStatus("loading");
    renderPage(doc, page, canvas.current, PAGE_WIDTH).then(
      () => live && setStatus("ready"),
      () => live && setStatus("failed"),
    );
    return () => {
      live = false;
    };
  }, [doc, page, canvas]);
  const pages = doc?.numPages ?? 0;
  return (
    <>
      <div className="study-pager">
        <button
          type="button"
          className="sb-icon-button"
          disabled={page <= 1}
          onClick={() => setPage(page - 1)}
          aria-label="Previous page"
        >
          <ChevronLeft size={18} aria-hidden />
        </button>
        <span>{pages ? `Page ${page} of ${pages}` : "Opening…"}</span>
        <button
          type="button"
          className="sb-icon-button"
          disabled={page >= pages}
          onClick={() => setPage(page + 1)}
          aria-label="Next page"
        >
          <ChevronRight size={18} aria-hidden />
        </button>
        <span className="study-muted" role="status">
          {status === "failed"
            ? "This page couldn't be shown."
            : status === "loading"
              ? "Drawing the page…"
              : ""}
        </span>
      </div>
      {surface(<canvas ref={canvas} aria-label={`Page ${page}`} role="img" />)}
    </>
  );
}

/** A text or note source. The student selects words and marks them. */
function TextMarks({
  text,
  marks,
  onMark,
}: {
  text: string;
  marks: Mark[];
  onMark: (anchor: Anchor) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState<{ start: number; end: number } | null>(null);
  useEffect(() => {
    const read = () => {
      const sel = document.getSelection();
      if (!sel?.rangeCount || sel.isCollapsed || !box.current?.contains(sel.anchorNode))
        return setRange(null);
      const r = sel.getRangeAt(0);
      const before = document.createRange();
      before.selectNodeContents(box.current);
      before.setEnd(r.startContainer, r.startOffset);
      const start = before.toString().length;
      setRange({ start, end: start + r.toString().length });
    };
    document.addEventListener("selectionchange", read);
    return () => document.removeEventListener("selectionchange", read);
  }, []);
  const cuts = [
    ...new Set([
      0,
      text.length,
      ...marks.flatMap((m) => (m.anchor.kind === "text" ? [m.anchor.start, m.anchor.end] : [])),
    ]),
  ]
    .filter((n) => n <= text.length)
    .sort((a, b) => a - b);
  return (
    <>
      <div className="study-pager">
        <button
          type="button"
          className="sb-secondary"
          disabled={!range}
          onClick={() => range && onMark({ kind: "text", ...range })}
        >
          Mark the selected words
        </button>
        {!range && <span className="study-muted">Select some words first.</span>}
      </div>
      <div className="study-text" ref={box}>
        {cuts.slice(0, -1).map((start, i) => {
          const end = cuts[i + 1]!;
          const piece = text.slice(start, end);
          const marked = marks.some(
            (m) => m.anchor.kind === "text" && m.anchor.start <= start && m.anchor.end >= end,
          );
          return marked ? <mark key={start}>{piece}</mark> : piece;
        })}
      </div>
    </>
  );
}

function MarkItem({
  n,
  mark,
  source,
  props,
  selected,
  attachmentFor,
}: {
  n: number;
  mark: Mark;
  source: Source;
  props: Props;
  selected: boolean;
  attachmentFor: (mark: Mark) => Promise<Attachment | null>;
}) {
  const { update, onAsk } = props;
  const [editing, setEditing] = useState<string | null>(null);
  const [count, setCount] = useState(5);
  const cards = useCardMaker(props);

  async function makeCards() {
    const attachment = await attachmentFor(mark).catch(() => null);
    const where = describeAnchor(source, mark.anchor);
    const what =
      mark.anchor.kind === "text"
        ? `this part of “${source.title}”`
        : `the area marked on ${where} of “${source.title}”`;
    await cards.run(
      flashcardRequest(what, count, attachment ? [attachment] : [], mark.body),
      count,
    );
  }

  async function askAbout() {
    const attachment = await attachmentFor(mark).catch(() => null);
    onAsk({
      text: markQuestion(source, mark),
      sourceIds: [source.id],
      attachments: attachment ? [attachment] : [],
    });
  }

  return (
    <li
      className="study-mark-item"
      data-selected={selected || undefined}
      aria-labelledby={`mark-${mark.id}`}
    >
      <p id={`mark-${mark.id}`}>
        <span className="study-mark-number" aria-hidden>
          {n}
        </span>
        <span className="study-sr">Mark {n}: </span>
        {mark.body}
      </p>
      <p className="study-muted">{describeAnchor(source, mark.anchor)}</p>
      {editing !== null ? (
        <form
          className="study-card-form"
          onSubmit={(e) => {
            e.preventDefault();
            void update((t) => editMark(t, source.id, mark.id, editing.trim(), new Date())).then(
              (ok) => ok && setEditing(null),
            );
          }}
        >
          <label>
            Your note on this mark
            <textarea
              value={editing}
              onChange={(e) => setEditing(e.target.value)}
              maxLength={2000}
            />
          </label>
          <div className="study-actions">
            <button type="submit" className="sb-primary" disabled={!editing.trim()}>
              Save
            </button>
            <button type="button" className="sb-secondary" onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div className="study-actions">
          <button type="button" className="sb-secondary" onClick={() => void askAbout()}>
            Ask about this
          </button>
          <button type="button" className="study-link" onClick={() => setEditing(mark.body)}>
            Edit
          </button>
          <button
            type="button"
            className="study-link"
            onClick={() => void update((t) => removeMark(t, source.id, mark.id, new Date()))}
          >
            Delete
          </button>
        </div>
      )}
      <form
        className="study-inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          void makeCards();
        }}
      >
        <label>
          Flashcards to make
          <select value={count} onChange={(e) => setCount(Number(e.target.value))}>
            {[3, 5, 10].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <button type="submit" className="sb-secondary" disabled={cards.status.busy}>
          Make flashcards
        </button>
      </form>
      {cards.report}
    </li>
  );
}

type CardStatus = { busy: boolean; text: string; deck?: ArtifactId };

/** Runs a flashcard request and files the cards in this source's deck. */
function useCardMaker({ ask, update, open, source }: Props) {
  const [status, setStatus] = useState<CardStatus>({ busy: false, text: "" });
  async function run(request: AskRequest, count: number) {
    setStatus({ busy: true, text: "Making cards. This can take up to a minute." });
    const result = await makeFlashcards(ask, request, count);
    if (!result.ok) return setStatus({ busy: false, text: result.message });
    const saved = await update((t) => addCardsFromSource(t, source, result.cards, new Date()));
    const deck = saved && deckForSource(saved, source.id);
    setStatus(
      deck
        ? {
            busy: false,
            text: `Made ${result.cards.length} flashcards in “${deck.title}”.`,
            deck: deck.id,
          }
        : { busy: false, text: "The cards couldn't be saved. Try again." },
    );
  }
  const report = status.text && (
    <p role="status" className="study-muted">
      {status.text}{" "}
      {status.deck && (
        <button
          type="button"
          className="study-link"
          onClick={() => open({ kind: "flashcards", id: status.deck! })}
        >
          Open the flashcards
        </button>
      )}
    </p>
  );
  return { status, run, report };
}

/**
 * Every topic write re-reads the topic, so `source.file` is a new object after each mark. Reads
 * are shared by content hash so the page is not reopened and redrawn on every change.
 */
const reads = new Map<string, Promise<Uint8Array>>();
const KEEP_READS = 4;
function readOnce(store: WorkspaceStore, topicId: TopicId, file: FileRef) {
  const key = `${topicId}/${file.sha256}`;
  let read = reads.get(key);
  if (!read) {
    read = store.readFile(topicId, file);
    read.catch(() => reads.delete(key));
    reads.set(key, read);
    for (const old of [...reads.keys()].slice(0, -KEEP_READS)) reads.delete(old);
  }
  return read;
}

/** Shows a PDF, picture or text with the student's marks, and lets them add, edit and delete marks. */
export function SourceViewer(props: Props) {
  const { topic, store, update, source } = props;
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [failed, setFailed] = useState(false);
  const [page, setPage] = useState(1);
  const [drawing, setDrawing] = useState<Drawing>({ mode: "view" });
  const [selected, setSelected] = useState<string | null>(null);
  const [body, setBody] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const file = "file" in source ? source.file : null;
  useEffect(() => {
    if (!file) return;
    let live = true;
    readOnce(store, topic.id, file).then(
      (b) => live && setBytes(b),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [store, topic.id, file]);
  const imageType = source.kind === "image" ? source.file.mediaType : null;
  const imageUrl = useMemo(
    () =>
      imageType && bytes
        ? URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: imageType }))
        : null,
    [bytes, imageType],
  );
  useEffect(() => () => void (imageUrl && URL.revokeObjectURL(imageUrl)), [imageUrl]);

  const allMarks = marksFor(topic, source.id)?.marks ?? [];
  const numbered = allMarks.map((mark, i) => ({ mark, n: i + 1 }));
  const visible = numbered.filter(
    ({ mark }) => mark.anchor.kind !== "pdf" || mark.anchor.page === page,
  );
  const boxes = visible.flatMap(({ mark, n }) =>
    mark.anchor.kind === "text" ? [] : [{ mark, n, rect: mark.anchor.rect }],
  );
  const anchorFor = (rect: Rect): Anchor =>
    source.kind === "pdf" ? { kind: "pdf", page, rect } : { kind: "image", rect };

  async function attachmentFor(mark: Mark): Promise<Attachment | null> {
    if (mark.anchor.kind === "text") {
      const quote = quotedText(source, mark.anchor);
      return quote ? { kind: "text", name: "marked-words.txt", text: quote } : null;
    }
    const surface = source.kind === "pdf" ? canvas.current : image.current;
    return surface ? cropToPng(surface, mark.anchor.rect) : null;
  }

  async function saveMark(anchor: Anchor) {
    const id = newItemId();
    if (await update((t) => addMark(t, source.id, { id, anchor, body: body.trim() }, new Date()))) {
      setDrawing({ mode: "view" });
      setBody("");
      setSelected(id);
    }
  }

  const surface = (content: React.ReactNode) => (
    <Surface
      marks={boxes}
      drawing={drawing}
      setDrawing={setDrawing}
      selected={selected}
      onSelect={setSelected}
      anchorFor={anchorFor}
    >
      {content}
    </Surface>
  );
  const isArea = source.kind === "pdf" || source.kind === "image";
  const whole: Rect = { x: 0, y: 0, width: 1, height: 1 };

  return (
    <article className="study-view study-source" aria-labelledby="source-heading">
      <div className="study-toolbar">
        <h2 id="source-heading">{source.title}</h2>
        {isArea && (
          <button
            type="button"
            className="sb-secondary"
            aria-pressed={drawing.mode !== "view"}
            onClick={() =>
              setDrawing(drawing.mode === "view" ? { mode: "mark" } : { mode: "view" })
            }
          >
            <SquareDashedMousePointer size={18} aria-hidden />
            {drawing.mode === "view" ? "Mark an area" : "Stop marking"}
          </button>
        )}
      </div>
      {drawing.mode === "mark" && (
        <p className="study-hint">
          Drag across the part you want to mark.{" "}
          <button
            type="button"
            className="study-link"
            onClick={() => setDrawing({ mode: "name", anchor: anchorFor(whole) })}
          >
            Mark the whole {source.kind === "pdf" ? "page" : "picture"} instead
          </button>
        </p>
      )}
      {drawing.mode === "name" && (
        <form
          className="study-card-form study-name-mark"
          onSubmit={(e) => {
            e.preventDefault();
            void saveMark(drawing.anchor);
          }}
        >
          <label>
            What is this part about? Write a word or a question.
            <textarea
              autoFocus
              value={body}
              onChange={(e) => setBody(e.target.value)}
              maxLength={2000}
            />
          </label>
          <div className="study-actions">
            <button type="submit" className="sb-primary" disabled={!body.trim()}>
              Save mark
            </button>
            <button
              type="button"
              className="sb-secondary"
              onClick={() => setDrawing({ mode: isArea ? "mark" : "view" })}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      <div className="study-source-body">
        <div className="study-page">
          {failed ? (
            <p role="alert">This file couldn't be opened. Try adding it to the topic again.</p>
          ) : source.kind === "pdf" ? (
            bytes ? (
              <PdfPages
                bytes={bytes}
                page={page}
                setPage={setPage}
                canvas={canvas}
                surface={surface}
              />
            ) : (
              <p>Opening…</p>
            )
          ) : source.kind === "image" ? (
            imageUrl ? (
              surface(<img ref={image} src={imageUrl} alt={source.title} />)
            ) : (
              <p>Opening…</p>
            )
          ) : (
            <TextMarks
              text={source.kind === "text" ? source.text : source.markdown}
              marks={allMarks}
              onMark={(anchor) => setDrawing({ mode: "name", anchor })}
            />
          )}
        </div>
        <section className="study-marks" aria-labelledby="marks-heading">
          <h3 id="marks-heading">{source.kind === "pdf" ? `Marks on page ${page}` : "Marks"}</h3>
          {visible.length ? (
            <ul>
              {visible.map(({ mark, n }) => (
                <MarkItem
                  key={mark.id}
                  n={n}
                  mark={mark}
                  source={source}
                  props={props}
                  selected={selected === mark.id}
                  attachmentFor={attachmentFor}
                />
              ))}
            </ul>
          ) : (
            <p className="study-muted">
              {isArea
                ? "Choose “Mark an area”, then drag across a part to ask about it or make flashcards from it."
                : "Select some words to mark them."}
            </p>
          )}
          <WholeSourceCards {...props} bytes={bytes} />
        </section>
      </div>
    </article>
  );
}

/** Flashcards from the whole file rather than one mark. */
function WholeSourceCards(props: Props & { bytes: Uint8Array | null }) {
  const { source, bytes } = props;
  const cards = useCardMaker(props);
  const request = () =>
    flashcardRequest(`this file, “${source.title}”`, 10, [
      sourceAttachment(source, bytes ?? undefined),
    ]);
  return (
    <div className="study-whole">
      <button
        type="button"
        className="study-link"
        disabled={cards.status.busy || ("file" in source && !bytes)}
        onClick={() => void cards.run(request(), 10)}
      >
        Make 10 flashcards from the whole file
      </button>
      {cards.report}
    </div>
  );
}
