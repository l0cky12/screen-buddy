"use client";

import { Minus, Plus } from "lucide-react";
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

const levels = [1, 1.5, 2, 3, 4, 6] as const;

export function ZoomView({ children, toggle }: { children: ReactNode; toggle: ReactNode }) {
  const [level, setLevel] = useState(0);
  const viewport = useRef<HTMLDivElement>(null);
  const center = useRef({ x: 0.5, y: 0.5 });
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const scale = levels[level]!;

  // Preserve the point the student was looking at, including after a pan.
  function zoom(next: number) {
    const view = viewport.current!;
    center.current = {
      x: (view.scrollLeft + view.clientWidth / 2) / view.scrollWidth,
      y: (view.scrollTop + view.clientHeight / 2) / view.scrollHeight,
    };
    setLevel(Math.min(levels.length - 1, Math.max(0, next)));
  }
  useLayoutEffect(() => {
    const view = viewport.current!;
    view.scrollLeft = center.current.x * view.scrollWidth - view.clientWidth / 2;
    view.scrollTop = center.current.y * view.scrollHeight - view.clientHeight / 2;
  }, [level]);

  return (
    <>
      <div
        ref={viewport}
        className="zoom-port"
        role="region"
        aria-label="Expanded image"
        tabIndex={0}
        data-zoomed={level > 0}
        style={{ "--zoom": scale } as CSSProperties}
        onKeyDown={(event) => {
          if (event.ctrlKey || event.metaKey || event.altKey) return;
          if (event.key === "+" || event.key === "=") zoom(level + 1);
          else if (event.key === "-") zoom(level - 1);
          else if (event.key === "0") zoom(0);
          else return;
          event.preventDefault();
        }}
        onPointerDown={(event) => {
          // Native touch scrolling keeps momentum and browser pinch zoom.
          if (!level || event.pointerType !== "mouse" || event.button !== 0) return;
          if ((event.target as Element).closest(".sb-pin")) return;
          const { scrollLeft: left, scrollTop: top } = event.currentTarget;
          drag.current = { x: event.clientX, y: event.clientY, left, top };
        }}
        onPointerMove={(event) => {
          const start = drag.current;
          if (!start || event.buttons !== 1) return;
          const dx = event.clientX - start.x;
          const dy = event.clientY - start.y;
          const view = event.currentTarget;
          if (!view.hasPointerCapture(event.pointerId)) {
            if (Math.hypot(dx, dy) < 4) return;
            view.setPointerCapture(event.pointerId);
          }
          view.scrollTo(start.left - dx, start.top - dy);
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
      >
        {children}
      </div>
      <div className="zoom-tools">
        {toggle}
        <div role="group" aria-label="Image zoom">
          <button
            type="button"
            className="sb-icon-button"
            disabled={level === 0}
            onClick={() => zoom(level - 1)}
            aria-label="Zoom out"
            title="Zoom out"
          >
            <Minus size={18} />
          </button>
          <button type="button" aria-label="Reset zoom" title="Reset zoom" onClick={() => zoom(0)}>
            <span aria-live="polite">{scale * 100}%</span>
          </button>
          <button
            type="button"
            className="sb-icon-button"
            disabled={level === levels.length - 1}
            onClick={() => zoom(level + 1)}
            aria-label="Zoom in"
            title="Zoom in"
          >
            <Plus size={18} />
          </button>
        </div>
      </div>
    </>
  );
}
