"use client";

import { useId, useState, type CSSProperties } from "react";
import type { Annotation, Card, Point } from "@screen-buddy/annotations";

function position({ x, y }: Point) {
  return { left: `${x * 100}%`, top: `${y * 100}%` };
}

function Pointer({ mark }: { mark: Point }) {
  const flipped = mark.x > 0.85;
  return (
    <span
      className="sb-cursor"
      style={
        {
          ...position(mark),
          "--flip": flipped ? -1 : 1,
          "--above": mark.y > 0.83 ? -1 : 1,
        } as CSSProperties
      }
      aria-hidden
    >
      <svg viewBox="0 0 32 36" fill="none">
        <path
          d="M2 3Q1 0 4 2L29 19Q32 21 28 21L18.5 21.5L13 31.5Q11 35 10 31Z"
          stroke="white"
          strokeWidth="2.25"
          strokeLinejoin="round"
          fill="currentColor"
        />
      </svg>
    </span>
  );
}

function Callout({ mark, number, passive }: { mark: Card; number: number; passive: boolean }) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const label = (
    <>
      <span className="sb-badge">{number}</span>
      {mark.title}
    </>
  );
  const style = {
    "--x": `${mark.x * 100}%`,
    "--y": `${mark.y * 100}%`,
    "--horizontal": mark.x < 0.27 ? "-20%" : mark.x > 0.73 ? "-80%" : "-50%",
  } as CSSProperties;
  return (
    <div
      className="sb-pin"
      data-above={mark.y > 0.56}
      style={style}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.preventDefault();
          e.stopPropagation();
          setOpen(false);
        }
      }}
    >
      {passive ? (
        <span className="sb-pin-label">{label}</span>
      ) : (
        <button
          type="button"
          className="sb-pin-label"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-controls={bodyId}
        >
          {label}
        </button>
      )}
      <span hidden={!passive && !open} id={bodyId} className="sb-pin-note">
        {mark.body}
      </span>
    </div>
  );
}

function arrowPath({ from, to }: Extract<Annotation, { type: "arrow" }>) {
  const x = from.x * 720,
    y = from.y * 450,
    dx = to.x * 720 - x,
    dy = to.y * 450 - y;
  const bend = Math.min(0.28, 50 / Math.hypot(dx, dy));
  const cx = Math.min(720, Math.max(0, x + dx / 2 + dy * bend));
  const cy = Math.min(450, Math.max(0, y + dy / 2 - dx * bend));
  return `M ${x},${y} Q ${cx},${cy} ${x + dx},${y + dy}`;
}

export function Overlay({
  annotations,
  passive = false,
}: {
  annotations: Annotation[];
  passive?: boolean;
}) {
  const id = useId().replace(/[^a-z0-9]/gi, "");
  const cards = annotations.filter((mark) => mark.type === "card");
  return (
    <div className="sb-overlay" data-passive={passive}>
      <svg className="sb-ink" viewBox="0 0 720 450" preserveAspectRatio="none" aria-hidden>
        <defs>
          <marker
            id={id}
            markerWidth="18"
            markerHeight="18"
            markerUnits="userSpaceOnUse"
            orient="auto"
            refX="15"
            refY="9"
          >
            <path
              d="M2 2 15 9 2 16"
              stroke="currentColor"
              strokeWidth="4"
              fill="none"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </marker>
        </defs>
        {annotations.map((mark, index) => {
          switch (mark.type) {
            case "box":
              return (
                <rect
                  key={index}
                  x={mark.x * 720}
                  y={mark.y * 450}
                  width={mark.width * 720}
                  height={mark.height * 450}
                  rx={7}
                  className="sb-marker"
                />
              );
            case "circle":
              return (
                <ellipse
                  key={index}
                  cx={mark.x * 720}
                  cy={mark.y * 450}
                  rx={mark.rx * 720}
                  ry={mark.ry * 450}
                  className="sb-line"
                  pathLength={1}
                />
              );
            case "arrow":
              return (
                <path
                  key={index}
                  d={arrowPath(mark)}
                  className="sb-line"
                  pathLength={1}
                  markerEnd={`url(#${id})`}
                />
              );
            default:
              return null;
          }
        })}
      </svg>
      {annotations.map(
        (mark, index) => mark.type === "pointer" && <Pointer key={index} mark={mark} />,
      )}
      {cards.map((mark, index) => (
        <Callout key={index} mark={mark} number={index + 1} passive={passive} />
      ))}
    </div>
  );
}
