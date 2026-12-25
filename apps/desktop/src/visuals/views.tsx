import { useEffect, useMemo, useRef, useState } from "react";
import { Minus, Plus, Scan } from "lucide-react";
import type { Topic } from "@screen-buddy/workspace";
import type { WorkspaceStore } from "@screen-buddy/workspace/store";
import {
  CANVAS,
  captions,
  storedVideoSchema,
  type DiagramArtifact,
  type PictureSource,
  type VideoArtifact,
} from "@screen-buddy/visuals";
import { drawFrame, sceneSvg } from "@screen-buddy/visuals/browser";

/** A blob: URL for bytes from the topic folder, revoked when `key` changes or the view goes away. */
function useObjectUrl(load: () => Promise<Blob>, key: string) {
  const [state, setState] = useState<{ key: string; url: string | null; failed: boolean } | null>(
    null,
  );
  useEffect(() => {
    let live = true;
    let made: string | null = null;
    load().then(
      (blob) => {
        if (!live) return;
        made = URL.createObjectURL(blob);
        setState({ key, url: made, failed: false });
      },
      () => live && setState({ key, url: null, failed: true }),
    );
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
    // `key` names the bytes; `load` is a new closure every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const current = state?.key === key ? state : null;
  return { url: current?.url ?? null, failed: current?.failed ?? false };
}

const ZOOMS = [0.5, 0.75, 1, 1.5, 2, 3];
/** Index of 100%: the whole diagram fits the panel. */
const FIT = 2;

export function DiagramView({
  artifact,
}: {
  topic: Topic;
  artifact: DiagramArtifact;
  store: WorkspaceStore;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(FIT);
  // The scene that failed to draw, so a replaced scene gets a fresh try.
  const [failedScene, setFailedScene] = useState<DiagramArtifact["scene"] | null>(null);
  const failed = failedScene === artifact.scene;

  useEffect(() => {
    let live = true;
    sceneSvg(artifact.scene).then(
      (svg) => {
        if (!live || !holder.current) return;
        svg.setAttribute("aria-hidden", "true");
        svg.setAttribute("focusable", "false");
        holder.current.replaceChildren(svg);
      },
      () => live && setFailedScene(artifact.scene),
    );
    return () => {
      live = false;
    };
  }, [artifact.scene]);

  const labels = artifact.scene.elements
    .filter((e) => e.type === "text" && typeof e.text === "string")
    .map((e) => String(e.text).replace(/\s+/g, " ").trim())
    .filter(Boolean);

  return (
    <figure className="visual diagram" aria-labelledby={`title-${artifact.id}`}>
      <div className="visual-bar">
        <h2 id={`title-${artifact.id}`}>{artifact.title}</h2>
        <div className="zoom" role="group" aria-label="Zoom">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0, z - 1))}
            disabled={zoom === 0}
            aria-label="Zoom out"
          >
            <Minus size={16} aria-hidden />
          </button>
          <button type="button" onClick={() => setZoom(FIT)} aria-label="Fit to the window">
            <Scan size={16} aria-hidden />
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(ZOOMS.length - 1, z + 1))}
            disabled={zoom === ZOOMS.length - 1}
            aria-label="Zoom in"
          >
            <Plus size={16} aria-hidden />
          </button>
        </div>
      </div>
      {failed ? (
        <p role="alert">This diagram couldn't be shown.</p>
      ) : (
        <div
          className="diagram-scroll"
          tabIndex={0}
          role="img"
          aria-label={`Diagram: ${artifact.title}`}
        >
          <div
            ref={holder}
            className="diagram-svg"
            data-fit={zoom === FIT || undefined}
            style={{ width: `${ZOOMS[zoom]! * 100}%` }}
          />
        </div>
      )}
      {labels.length > 0 && (
        <details>
          <summary>Text in this diagram</summary>
          <ul>
            {labels.map((label, i) => (
              <li key={i}>{label}</li>
            ))}
          </ul>
        </details>
      )}
    </figure>
  );
}

export function VideoView({
  topic,
  artifact,
  store,
}: {
  topic: Topic;
  artifact: VideoArtifact;
  store: WorkspaceStore;
}) {
  const stored = storedVideoSchema.safeParse(JSON.parse(artifact.script));
  const video = useObjectUrl(
    async () =>
      new Blob([(await store.readFile(topic.id, artifact.file)) as Uint8Array<ArrayBuffer>], {
        type: artifact.file.mediaType,
      }),
    artifact.file.sha256,
  );
  const track = useObjectUrl(async () => {
    if (!stored.success) throw new Error("no script");
    return new Blob([captions(stored.data.script, stored.data.timeline)], { type: "text/vtt" });
  }, `${artifact.id}-captions`);
  const seconds = Math.round(artifact.durationMs / 1000);
  // Every element fades in from nothing, so frame 0 is a blank background. Show a moment from the
  // first scene instead, drawn from the script (img-src allows data: URLs).
  const poster = useMemo(() => {
    if (!stored.success) return undefined;
    const { script, timeline } = stored.data;
    const canvas = document.createElement("canvas");
    canvas.width = CANVAS.width;
    canvas.height = CANVAS.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return undefined;
    drawFrame(ctx, script, timeline, Math.min(3, (timeline.starts[1] ?? timeline.total) - 0.1));
    return canvas.toDataURL("image/jpeg", 0.85);
    // The script of a saved video never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [artifact.id]);

  return (
    <figure className="visual video" aria-labelledby={`title-${artifact.id}`}>
      <div className="visual-bar">
        <h2 id={`title-${artifact.id}`}>{artifact.title}</h2>
        <span className="small">{seconds} seconds</span>
      </div>
      {video.failed ? (
        <p role="alert">This video couldn't be opened.</p>
      ) : video.url ? (
        <video
          controls
          preload="metadata"
          src={video.url}
          poster={poster}
          aria-label={`Video: ${artifact.title}`}
        >
          {track.url && (
            <track kind="captions" srcLang="en" label="English" src={track.url} default />
          )}
        </video>
      ) : (
        <p className="small">Opening the video…</p>
      )}
      {stored.success && (
        <details>
          <summary>What the narrator says</summary>
          <ol>
            {stored.data.script.scenes.map((scene, i) => (
              <li key={i}>{scene.narration}</li>
            ))}
          </ol>
        </details>
      )}
    </figure>
  );
}

export function PictureView({
  topic,
  source,
  store,
}: {
  topic: Topic;
  source: PictureSource;
  store: WorkspaceStore;
}) {
  const picture = useObjectUrl(
    async () =>
      new Blob([(await store.readFile(topic.id, source.file)) as Uint8Array<ArrayBuffer>], {
        type: source.file.mediaType,
      }),
    source.file.sha256,
  );
  return (
    <figure className="visual picture" aria-labelledby={`title-${source.id}`}>
      <div className="visual-bar">
        <h2 id={`title-${source.id}`}>{source.title}</h2>
      </div>
      {picture.failed ? (
        <p role="alert">This picture couldn't be opened.</p>
      ) : picture.url ? (
        <img src={picture.url} alt={source.title} width={source.width} height={source.height} />
      ) : (
        <p className="small">Opening the picture…</p>
      )}
    </figure>
  );
}
