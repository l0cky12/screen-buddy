"use client";

import type { Point } from "@screen-buddy/annotations";

const center = { x: 0.5, y: 0.5 };
const clamp = (value: number) => Math.max(0, Math.min(1, value));
const directions = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
} as const;

export function SpotPicker({
  point,
  preview,
  mark,
}: {
  point: Point | undefined;
  preview: boolean;
  mark: (point: Point) => void;
}) {
  const instructions =
    "Use arrow keys to move the spot. Hold Shift for smaller steps. Home centers it.";
  return (
    <>
      <button
        type="button"
        className="sb-pick"
        aria-label="Mark a spot on this screenshot"
        aria-description={instructions}
        title={instructions}
        onKeyDown={(event) => {
          if (event.altKey || event.metaKey || event.ctrlKey) return;
          if (event.key === "Home") {
            event.preventDefault();
            mark(center);
          } else if (Object.hasOwn(directions, event.key)) {
            event.preventDefault();
            const [dx, dy] = directions[event.key as keyof typeof directions];
            const step = event.shiftKey ? 0.01 : 0.05;
            const { x, y } = point ?? center;
            mark({ x: clamp(x + dx * step), y: clamp(y + dy * step) });
          }
        }}
        onClick={(event) => {
          if (!event.detail) return mark(point ?? center);
          const rect = event.currentTarget.getBoundingClientRect();
          mark({
            x: clamp((event.clientX - rect.x) / rect.width),
            y: clamp((event.clientY - rect.y) / rect.height),
          });
        }}
      />
      {preview && point && (
        <span className="sb-spot" style={{ left: point.x * 100 + "%", top: point.y * 100 + "%" }} />
      )}
      <span className="sb-sr-only" role="status">
        {preview &&
          point &&
          `Spot selected, ${Math.round(point.x * 100)}% across, ${Math.round(point.y * 100)}% down.`}
      </span>
    </>
  );
}
