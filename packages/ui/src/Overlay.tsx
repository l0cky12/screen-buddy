"use client";

import { useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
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

interface CalloutProps {
  mark: Card;
  number: number;
  passive: boolean;
  open: boolean;
  toggle: () => void;
}

function Callout({ mark, number, passive, open, toggle }: CalloutProps) {
  const bodyId = useId();
  const label = (
    <>
      <span className="sb-badge">{number}</span>
      <span className="sb-pin-title">{mark.title}</span>
    </>
  );
  const style = {
    "--x": `${mark.x * 100}%`,
    "--y": `${mark.y * 100}%`,
  } as CSSProperties;
  return (
    <div
      className="sb-pin"
      data-above={mark.y > 0.5}
      style={style}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open && !passive) {
          e.preventDefault();
          e.stopPropagation();
          e.currentTarget.querySelector("button")?.focus();
          toggle();
        }
      }}
    >
      <div className="sb-anchor">
        {passive ? (
          <span className="sb-pin-label">{label}</span>
        ) : (
          <button
            type="button"
            className="sb-pin-label"
            onClick={toggle}
            aria-expanded={open}
            aria-controls={bodyId}
          >
            {label}
          </button>
        )}
      </div>
      <span hidden={!open} id={bodyId} className="sb-pin-note" tabIndex={passive ? undefined : 0}>
        {mark.body}
      </span>
    </div>
  );
}

export function AnnotationNotes({ annotations }: { annotations: Annotation[] }) {
  const cards = annotations.filter((mark) => mark.type === "card");
  if (!cards.length) return null;
  return (
    <details className="sb-notes">
      <summary>{cards.length === 1 ? "1 image note" : cards.length + " image notes"}</summary>
      <ol>
        {cards.map(({ title, body }, index) => (
          <li key={index}>
            <strong>{title}</strong>
            {body}
          </li>
        ))}
      </ol>
    </details>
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

// Measure the rendered badges so the amount of space depends on the font,
// zoom level and screen size. Leave the underlying SVG targets untouched.
function labelCenters(layer: HTMLElement, cards: Card[], passive: boolean) {
  const height = layer.clientHeight;
  if (!height) return [];
  const labels = Array.from(layer.querySelectorAll(".sb-pin-label"), (node) =>
    node.getBoundingClientRect(),
  );
  const placed: number[] = [];
  labels.forEach((box, index) => {
    const wanted = Math.max(25, Math.min(height - 25, cards[index]!.y * height));
    const conflicts = placed.flatMap((y, previous) => {
      const other = labels[previous]!;
      if (box.right + 6 < other.left || box.left > other.right + 6) return [];
      const gap = (other.height + box.height) / 2 + (passive ? 112 : 8);
      return [{ top: y - gap, bottom: y + gap }];
    });
    const candidates = [wanted, ...conflicts.flatMap(({ top, bottom }) => [top, bottom])];
    const best = candidates
      .filter((y) => y >= 25 && y <= height - 25)
      .filter((y) => conflicts.every(({ top, bottom }) => y <= top || y >= bottom))
      .sort((a, b) => Math.abs(a - wanted) - Math.abs(b - wanted))[0];
    placed.push(best ?? wanted);
  });
  return placed.map((center) => center / height);
}

export function Overlay({
  annotations,
  passive = false,
}: {
  annotations: Annotation[];
  passive?: boolean;
}) {
  const id = useId().replace(/[^a-z0-9]/gi, "");
  const [active, setActive] = useState<number | null>(null);
  const layer = useRef<HTMLDivElement>(null);
  const [centers, setCenters] = useState<number[]>([]);
  const cards = useMemo(() => annotations.filter((mark) => mark.type === "card"), [annotations]);
  useLayoutEffect(() => {
    const root = layer.current;
    if (!root || cards.length < 2) return;
    const observer = new ResizeObserver(() => setCenters(labelCenters(root, cards, passive)));
    observer.observe(root);
    root.querySelectorAll(".sb-pin-label").forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, [cards, passive]);
  return (
    <div className="sb-overlay" ref={layer} data-passive={passive}>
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
        <Callout
          key={index}
          mark={cards.length > 1 ? { ...mark, y: centers[index] ?? mark.y } : mark}
          number={index + 1}
          passive={passive}
          open={passive || active === index}
          toggle={() => setActive(active === index ? null : index)}
        />
      ))}
    </div>
  );
}
