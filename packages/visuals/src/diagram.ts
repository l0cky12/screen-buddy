/**
 * Reading a model's diagram reply. Pure, so it runs in Node tests and in the webview.
 *
 * The model writes an Excalidraw element skeleton (spikes/diagrams: legible 20/20 against
 * Mermaid's 15/20 and 17/20). This module keeps only the fields the prompt allows, repairs
 * arrows whose ends miss their boxes, and recognises a Mermaid reply for the fallback path.
 * Turning the result into Excalidraw elements needs the DOM; see scene.ts.
 */
import { z } from "zod";

/** What the student is told while a diagram is being made (measured p50 23 s and 40 s). */
export const DIAGRAM_WAIT = "This usually takes 20 to 40 seconds.";

const MIN_ELEMENTS = 3;
const MAX_ELEMENTS = 400;
/** A bound arrow end further than this from its box gets moved onto the box's edge. */
const SNAP_PX = 24;

const finite = z.number().finite();
const coordinate = finite.min(-5000).max(5000);
const size = finite.positive().max(5000);
const color = z.string().regex(/^#[0-9a-fA-F]{3,8}$|^transparent$/);
/** Drops control characters but keeps line breaks, which Excalidraw draws as new lines. */
const withoutControls = (s: string) =>
  [...s].filter((c) => c === "\n" || (c >= " " && c !== "\u007f")).join("");
const shortText = z.string().max(400).transform(withoutControls);
const point = z.tuple([coordinate, coordinate]);
const ref = z.object({ id: z.string().min(1).max(64) });
const style = {
  strokeColor: color.optional(),
  backgroundColor: color.optional(),
  fillStyle: z.enum(["solid", "hachure", "cross-hatch", "zigzag"]).optional(),
  strokeWidth: finite.min(0.5).max(16).optional(),
  strokeStyle: z.enum(["solid", "dashed", "dotted"]).optional(),
};
const label = z.object({ text: shortText, fontSize: finite.min(8).max(96).optional() });

/**
 * The element kinds the prompt (system-skeleton.md) allows. `z.object` drops every other key, so
 * nothing the model invents (links, images, custom data) reaches Excalidraw.
 */
const shapeSchema = z.object({
  type: z.enum(["rectangle", "ellipse", "diamond"]),
  id: z.string().min(1).max(64).optional(),
  x: coordinate,
  y: coordinate,
  width: size,
  height: size,
  label: label.optional(),
  ...style,
});
const textSchema = z.object({
  type: z.literal("text"),
  x: coordinate,
  y: coordinate,
  text: shortText.refine((s) => s.trim().length > 0),
  fontSize: finite.min(8).max(96).optional(),
  strokeColor: color.optional(),
});
const linearSchema = z.object({
  type: z.enum(["arrow", "line"]),
  x: coordinate,
  y: coordinate,
  points: z.array(point).min(2).max(100).optional(),
  start: ref.optional(),
  end: ref.optional(),
  label: label.optional(),
  startArrowhead: z.enum(["arrow", "triangle", "dot", "bar"]).nullable().optional(),
  endArrowhead: z.enum(["arrow", "triangle", "dot", "bar"]).nullable().optional(),
  ...style,
});
const elementSchema = z.discriminatedUnion("type", [shapeSchema, textSchema, linearSchema]);

export type Shape = z.infer<typeof shapeSchema>;
export type LinearElement = z.infer<typeof linearSchema>;
export type SkeletonElement = z.infer<typeof elementSchema>;
type Point = [number, number];

export type DiagramDraft =
  { format: "skeleton"; elements: SkeletonElement[] } | { format: "mermaid"; code: string };

export type DraftResult = { ok: true; draft: DiagramDraft } | { ok: false; reason: string };

const MERMAID_START =
  /^(flowchart|graph|sequenceDiagram|classDiagram|erDiagram|stateDiagram|gantt|quadrantChart|timeline)\b/;

/** The first fenced block, or the whole reply when it is unfenced. */
function extract(text: string): { lang: string; code: string } {
  const fenced = /```[ \t]*([\w-]*)[ \t]*\r?\n([\s\S]*?)```/.exec(text);
  if (fenced) return { lang: fenced[1]!.toLowerCase(), code: fenced[2]!.trim() };
  return { lang: "", code: text.trim() };
}

/**
 * Reads a reply into a draft. A skeleton is checked element by element: an element the prompt
 * does not allow is dropped, and the reply fails only when fewer than 3 usable elements remain.
 */
export function readDiagramReply(text: string): DraftResult {
  const { lang, code } = extract(text);
  if (lang === "mermaid" || MERMAID_START.test(code))
    return { ok: true, draft: { format: "mermaid", code } };

  let json: unknown;
  try {
    json = JSON.parse(code);
  } catch {
    return { ok: false, reason: "The reply is not JSON." };
  }
  if (!Array.isArray(json)) return { ok: false, reason: "The reply is not a JSON array." };
  const elements = json.slice(0, MAX_ELEMENTS).flatMap((item) => {
    const parsed = elementSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
  const repaired = repairArrows(elements);
  if (repaired.length < MIN_ELEMENTS)
    return { ok: false, reason: `Only ${repaired.length} usable elements.` };
  return { ok: true, draft: { format: "skeleton", elements: repaired } };
}

const isShape = (e: SkeletonElement): e is Shape =>
  e.type === "rectangle" || e.type === "ellipse" || e.type === "diamond";

/** Shapes by id, the targets arrows bind to. */
function shapesById(elements: SkeletonElement[]) {
  const shapes = new Map<string, Shape>();
  for (const e of elements) if (isShape(e) && e.id) shapes.set(e.id, e);
  return shapes;
}

const center = (s: Shape): Point => [s.x + s.width / 2, s.y + s.height / 2];

/** Where the ray from the shape's centre towards `toward` leaves the shape. */
export function edgePoint(shape: Shape, toward: Point): Point {
  const [cx, cy] = center(shape);
  const dx = toward[0] - cx;
  const dy = toward[1] - cy;
  if (dx === 0 && dy === 0) return [cx, cy];
  const a = shape.width / 2;
  const b = shape.height / 2;
  let t: number;
  if (shape.type === "ellipse") t = 1 / Math.sqrt((dx * dx) / (a * a) + (dy * dy) / (b * b));
  else if (shape.type === "diamond") t = 1 / (Math.abs(dx) / a + Math.abs(dy) / b);
  else t = Math.min(dx === 0 ? Infinity : a / Math.abs(dx), dy === 0 ? Infinity : b / Math.abs(dy));
  return [cx + dx * t, cy + dy * t];
}

function distanceToBox(p: Point, s: Shape) {
  const dx = Math.max(s.x - p[0], 0, p[0] - (s.x + s.width));
  const dy = Math.max(s.y - p[1], 0, p[1] - (s.y + s.height));
  return Math.hypot(dx, dy);
}

/**
 * Makes every bound arrow reach its boxes.
 *
 * - An arrow bound at both ends with no `points` (the spike's v1 failure: a 100 px stub) gets a
 *   straight line from edge to edge.
 * - A bound end more than 24 px from its box moves onto the box's edge, keeping any bends.
 * - A binding to an id that no box has is dropped. An arrow left with no points is dropped.
 */
export function repairArrows(elements: SkeletonElement[]): SkeletonElement[] {
  const shapes = shapesById(elements);

  return elements.flatMap((e): SkeletonElement[] => {
    if (e.type !== "arrow" && e.type !== "line") return [e];
    const start = e.start && shapes.get(e.start.id);
    const end = e.end && shapes.get(e.end.id);
    const arrow: LinearElement = {
      ...e,
      start: start ? e.start : undefined,
      end: end ? e.end : undefined,
    };

    if (!arrow.points) {
      if (!start || !end) return [];
      const from = edgePoint(start, center(end));
      const to = edgePoint(end, center(start));
      return [
        {
          ...arrow,
          x: from[0],
          y: from[1],
          points: [
            [0, 0],
            [to[0] - from[0], to[1] - from[1]],
          ],
        },
      ];
    }

    const absolute = arrow.points.map(([px, py]): Point => [arrow.x + px, arrow.y + py]);
    const last = absolute.length - 1;
    if (start && distanceToBox(absolute[0]!, start) > SNAP_PX)
      absolute[0] = edgePoint(start, absolute[1]!);
    if (end && distanceToBox(absolute[last]!, end) > SNAP_PX)
      absolute[last] = edgePoint(end, absolute[last - 1]!);
    const [ox, oy] = absolute[0]!;
    return [
      { ...arrow, x: ox, y: oy, points: absolute.map(([px, py]): Point => [px - ox, py - oy]) },
    ];
  });
}

/** Bound arrow ends that miss their box by more than 24 px. The repair should leave none. */
export function danglingEnds(elements: SkeletonElement[]): number {
  const shapes = shapesById(elements);
  let count = 0;
  for (const e of elements) {
    if (e.type !== "arrow" && e.type !== "line") continue;
    const points = e.points ?? [
      [0, 0],
      [100, 0],
    ];
    const ends: Point[] = [points[0]!, points.at(-1)!].map(([px, py]) => [e.x + px, e.y + py]);
    [e.start, e.end].forEach((binding, i) => {
      const shape = binding && shapes.get(binding.id);
      if (shape && distanceToBox(ends[i]!, shape) > SNAP_PX) count++;
    });
  }
  return count;
}
