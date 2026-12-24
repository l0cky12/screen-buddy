"use client";

import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { models, type ModelCard } from "@screen-buddy/annotations";
import { demoModel } from "@screen-buddy/annotations/demo";
import { Dialog } from "./Dialog";
import { renderEarth, initialView, type Texture } from "./earth";
import { drawGeometry } from "./geometry";

const turns = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
} as const;

async function earthMap(): Promise<Texture> {
  const img = new Image();
  img.src = new URL("./earth-map.webp", import.meta.url).href;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const context = canvas.getContext("2d")!;
  context.drawImage(img, 0, 0);
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

export function ModelDialog({
  card,
  demo,
  close,
}: {
  card: ModelCard;
  demo: boolean;
  close: () => void;
}) {
  const [selected, setSelected] = useState(card);
  return (
    <Dialog title={selected.title} close={close}>
      <ModelViewer key={selected.model} card={selected} />
      {demo && (
        <label className="sb-model-picker">
          Explore models
          <select
            value={selected.model}
            onChange={(event) => {
              const model = models.find((name) => name === event.target.value);
              if (model) setSelected(demoModel(model));
            }}
          >
            {models.map((model) => (
              <option key={model} value={model}>
                {demoModel(model).title}
              </option>
            ))}
          </select>
        </label>
      )}
    </Dialog>
  );
}

function ModelViewer({ card }: { card: ModelCard }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  const view = useRef({ ...initialView });
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const redraw = useRef<() => void>(() => {});
  const { model } = card;
  useEffect(() => {
    const target = canvas.current!;
    const ctx = target.getContext("2d");
    if (!ctx) {
      const error = requestAnimationFrame(() => setFailed(true));
      return () => cancelAnimationFrame(error);
    }
    let map: Texture | undefined;
    let frame = 0;
    let active = true;
    const draw = () => {
      frame = 0;
      if (!active) return;
      const cap = model === "earth" ? (drag.current ? 300 : 800) : 1500;
      const size = Math.min(
        cap,
        Math.max(1, Math.round(target.clientWidth * window.devicePixelRatio)),
      );
      if (target.width !== size || target.height !== size) {
        target.width = size;
        target.height = size;
      }
      if (model === "earth") {
        if (!map) return;
        const output = ctx.createImageData(size, size);
        renderEarth(output, map, view.current);
        ctx.putImageData(output, 0, 0);
      } else drawGeometry(ctx, model, view.current);
    };
    redraw.current = () => {
      if (!frame && active) frame = requestAnimationFrame(draw);
    };
    const observer = new ResizeObserver(redraw.current);
    observer.observe(target);
    if (model === "earth") {
      void earthMap()
        .then((result) => {
          map = result;
          redraw.current();
        })
        .catch(() => {
          if (active) setFailed(true);
        });
    }
    redraw.current();
    return () => {
      active = false;
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [model]);

  function turn(dx: number, dy: number) {
    // The globe rotates the camera. The meshes rotate the object itself.
    const direction = model === "earth" ? -1 : 1;
    view.current.yaw += direction * dx;
    view.current.pitch = Math.min(
      Math.PI / 2,
      Math.max(-Math.PI / 2, view.current.pitch - direction * dy),
    );
    redraw.current();
  }
  function reset() {
    view.current = { ...initialView };
    redraw.current();
  }

  return (
    <figure className="sb-model">
      <div className="sb-canvas-wrap">
        <canvas
          ref={canvas}
          width={600}
          height={600}
          tabIndex={0}
          role="img"
          aria-label={card.title + ". Drag or use the arrow keys to rotate. Press Home to reset."}
          onKeyDown={(event) => {
            if (event.key === "Home") {
              event.preventDefault();
              reset();
              return;
            }
            if (Object.hasOwn(turns, event.key)) {
              const [dx, dy] = turns[event.key as keyof typeof turns];
              event.preventDefault();
              turn(dx * 0.24, dy * 0.24);
            }
          }}
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
          }}
          onPointerMove={(event) => {
            const start = drag.current;
            if (!start || start.id !== event.pointerId) return;
            const factor = Math.PI / event.currentTarget.clientWidth;
            turn((event.clientX - start.x) * factor, (event.clientY - start.y) * factor);
            start.x = event.clientX;
            start.y = event.clientY;
          }}
          onLostPointerCapture={() => {
            drag.current = null;
            redraw.current();
          }}
        />
        {failed && <span role="alert">Couldn’t draw this model. Reopen it to try again.</span>}
      </div>
      <div className="sb-turn" role="group" aria-label="Rotate model">
        {[ChevronLeft, ChevronRight, ChevronUp, ChevronDown].map((Icon, i) => {
          const key = Object.keys(turns)[i]! as keyof typeof turns;
          const [dx, dy] = turns[key];
          const label = "Rotate " + key.slice(5).toLowerCase();
          return (
            <button
              key={key}
              type="button"
              aria-label={label}
              title={label}
              onClick={() => turn(dx * 0.35, dy * 0.35)}
            >
              <Icon size={19} />
            </button>
          );
        })}
        <button type="button" onClick={reset} aria-label="Reset rotation" title="Reset rotation">
          <RotateCcw size={17} />
        </button>
      </div>
      <figcaption aria-live="polite">{card.caption}</figcaption>
    </figure>
  );
}
