/**
 * Draws one frame of a scene script. A pure function of (script, timeline, t): the encoder calls it
 * at fixed frame times, so narration and pictures line up by construction (spikes/video: 32/32
 * speech starts matched, against 0/5 for real-time capture).
 */
import { CANVAS, sceneAt, type SceneScript, type Timeline, type VideoElement } from "./video.ts";

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Point = readonly [number, number];

const FONT = '"Segoe UI", system-ui, -apple-system, sans-serif';
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const easeOut = (p: number) => 1 - Math.pow(1 - p, 3);
const easeBack = (p: number) => 1 + 2.70158 * Math.pow(p - 1, 3) + 1.70158 * Math.pow(p - 1, 2);
const ease = (p: number) => p * p * (3 - 2 * p);

type Text = Extract<VideoElement, { type: "text" }>;
const fontFor = (e: Text) => `${e.bold ? "bold " : ""}${Math.round(e.size)}px ${FONT}`;

function wrap(ctx: Ctx, text: string, maxWidth: number) {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

/** Bounding box of a text element, for the layout check. */
export function textBox(ctx: Ctx, e: Text) {
  ctx.font = fontFor(e);
  const lines = wrap(ctx, e.text, e.maxWidth ?? 1100);
  const lineHeight = e.size * 1.25;
  const width = Math.max(0, ...lines.map((l) => ctx.measureText(l).width));
  const align = e.align ?? "left";
  const x0 = align === "center" ? e.x - width / 2 : align === "right" ? e.x - width : e.x;
  const y0 = e.y - lineHeight / 2;
  return { x0, x1: x0 + width, y0, y1: y0 + lineHeight * lines.length, lines, lineHeight };
}

function anchor(e: VideoElement): Point {
  switch (e.type) {
    case "line":
    case "arrow":
      return [e.x1, e.y1];
    case "polyline":
      return e.points[0]!;
    default:
      return [e.x, e.y];
  }
}

function center(e: VideoElement): Point {
  switch (e.type) {
    case "rect":
      return [e.x + e.w / 2, e.y + e.h / 2];
    case "line":
    case "arrow":
      return [(e.x1 + e.x2) / 2, (e.y1 + e.y2) / 2];
    case "polyline": {
      const xs = e.points.map((p) => p[0]);
      const ys = e.points.map((p) => p[1]);
      return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
    }
    default:
      return [e.x, e.y];
  }
}

function drawLabel(ctx: Ctx, e: Extract<VideoElement, { type: "rect" | "circle" }>, at: Point) {
  if (!e.label) return;
  ctx.fillStyle = e.labelColor ?? "#ffffff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `bold ${e.labelSize ?? 32}px ${FONT}`;
  ctx.fillText(e.label, at[0], at[1]);
}

function arrowHead(ctx: Ctx, from: Point, to: Point, color: string, width: number) {
  const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
  const size = Math.max(14, width * 3.2);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(to[0], to[1]);
  ctx.lineTo(to[0] - size * Math.cos(angle - 0.45), to[1] - size * Math.sin(angle - 0.45));
  ctx.lineTo(to[0] - size * Math.cos(angle + 0.45), to[1] - size * Math.sin(angle + 0.45));
  ctx.closePath();
  ctx.fill();
}

function drawElement(ctx: Ctx, e: VideoElement, t: number) {
  const at = e.at ?? 0;
  if (t < at) return;
  const anim = e.anim ?? "fade";
  const p = clamp01((t - at) / Math.max(0.01, e.animDuration ?? 0.5));
  const linear = e.type === "line" || e.type === "arrow" || e.type === "polyline";
  let alpha = 1;
  let scale = 1;
  let dy = 0;
  let drawn = 1;
  let typed = 1;
  if (anim === "fade") alpha = ease(p);
  else if (anim === "pop") {
    alpha = clamp01(p * 2);
    scale = 0.5 + 0.5 * easeBack(p);
  } else if (anim === "slide-up") {
    alpha = ease(p);
    dy = 40 * (1 - easeOut(p));
  } else if (anim === "draw") {
    if (linear) drawn = ease(p);
    else alpha = ease(p);
  } else if (anim === "type") {
    if (e.type === "text") typed = p;
    else alpha = ease(p);
  }
  let mx = 0;
  let my = 0;
  if (e.move) {
    const [ax, ay] = anchor(e);
    const mp = ease(clamp01((t - (e.move.at ?? at)) / Math.max(0.01, e.move.duration ?? 1)));
    mx = (e.move.to[0] - ax) * mp;
    my = (e.move.to[1] - ay) * mp;
  }

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(mx, my + dy);
  if (scale !== 1) {
    const [cx, cy] = center(e);
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    ctx.translate(-cx, -cy);
  }
  switch (e.type) {
    case "text": {
      const box = textBox(ctx, e);
      ctx.font = fontFor(e);
      ctx.fillStyle = e.color ?? "#ffffff";
      ctx.textBaseline = "middle";
      ctx.textAlign = e.align ?? "left";
      let budget = Math.ceil(e.text.length * typed);
      box.lines.forEach((line, i) => {
        if (budget <= 0) return;
        ctx.fillText(line.slice(0, budget), e.x, e.y + i * box.lineHeight);
        budget -= line.length + 1;
      });
      break;
    }
    case "rect": {
      ctx.beginPath();
      ctx.roundRect(e.x, e.y, e.w, e.h, Math.min(e.radius ?? 0, e.w / 2, e.h / 2));
      if (e.fill) {
        ctx.fillStyle = e.fill;
        ctx.fill();
      }
      if (e.stroke) {
        ctx.strokeStyle = e.stroke;
        ctx.lineWidth = e.strokeWidth ?? 3;
        ctx.stroke();
      }
      drawLabel(ctx, e, [e.x + e.w / 2, e.y + e.h / 2]);
      break;
    }
    case "circle": {
      ctx.beginPath();
      ctx.arc(e.x, e.y, e.r, 0, Math.PI * 2);
      if (e.fill) {
        ctx.fillStyle = e.fill;
        ctx.fill();
      }
      if (e.stroke) {
        ctx.strokeStyle = e.stroke;
        ctx.lineWidth = e.strokeWidth ?? 3;
        ctx.stroke();
      }
      drawLabel(ctx, e, [e.x, e.y]);
      break;
    }
    case "line":
    case "arrow": {
      const color = e.color ?? "#ffffff";
      const width = e.width ?? 4;
      const to: Point = [e.x1 + (e.x2 - e.x1) * drawn, e.y1 + (e.y2 - e.y1) * drawn];
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(e.x1, e.y1);
      ctx.lineTo(to[0], to[1]);
      ctx.stroke();
      if (e.type === "arrow" && drawn > 0.05) arrowHead(ctx, [e.x1, e.y1], to, color, width);
      break;
    }
    case "polyline": {
      const pts = e.points;
      const lengths = pts.slice(1).map((q, i) => Math.hypot(q[0] - pts[i]![0], q[1] - pts[i]![1]));
      let left = lengths.reduce((a, b) => a + b, 0) * drawn;
      ctx.beginPath();
      ctx.moveTo(pts[0]![0], pts[0]![1]);
      for (let i = 1; i < pts.length && left > 0; i++) {
        const [px, py] = pts[i - 1]!;
        const [qx, qy] = pts[i]!;
        const f = Math.min(1, left / (lengths[i - 1] || 1));
        ctx.lineTo(px + (qx - px) * f, py + (qy - py) * f);
        left -= lengths[i - 1]!;
      }
      if (e.fill && drawn >= 1) {
        ctx.fillStyle = e.fill;
        ctx.fill();
      }
      ctx.strokeStyle = e.color ?? "#ffffff";
      ctx.lineWidth = e.width ?? 4;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.stroke();
      break;
    }
  }
  ctx.restore();
}

/** Draws the picture at absolute time `t` seconds. */
export function drawFrame(
  ctx: Ctx,
  script: SceneScript,
  timeline: Pick<Timeline, "starts">,
  t: number,
) {
  ctx.globalAlpha = 1;
  ctx.fillStyle = script.background;
  ctx.fillRect(0, 0, CANVAS.width, CANVAS.height);
  const { index, local } = sceneAt(timeline, t);
  for (const e of script.scenes[index]?.elements ?? []) drawElement(ctx, e, local);
}
