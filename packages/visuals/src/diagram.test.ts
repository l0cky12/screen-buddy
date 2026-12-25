import { describe, expect, it } from "vitest";
import {
  danglingEnds,
  edgePoint,
  readDiagramReply,
  type Shape,
  type SkeletonElement,
} from "./diagram.ts";
import { list, read } from "./testing.ts";

const prompts = JSON.parse(read("spikes/diagrams/prompts.json")) as { id: string }[];
const outputs = (model: string, pipeline: string) =>
  list(`spikes/diagrams/outputs/${model}/${pipeline}/`)
    .filter((f) => f.endsWith(".txt"))
    .map((f) => ({
      id: f.slice(0, -4),
      text: read(`spikes/diagrams/outputs/${model}/${pipeline}/${f}`),
    }));

/** The skeleton as the model wrote it, with no checks, for before/after comparisons. */
function rawSkeleton(text: string): SkeletonElement[] {
  const fenced = /```[ \t]*[\w-]*[ \t]*\r?\n([\s\S]*?)```/.exec(text);
  return JSON.parse(fenced ? fenced[1]! : text) as SkeletonElement[];
}

describe("recorded skeleton replies", () => {
  it.each(["claude", "codex"])(
    "%s: all 20 prompts read as skeletons with every bound arrow reaching its box",
    (model) => {
      const replies = outputs(model, "skeleton");
      expect(replies.map((r) => r.id).sort()).toEqual(prompts.map((p) => p.id));
      for (const { id, text } of replies) {
        const result = readDiagramReply(text);
        expect(result.ok, id).toBe(true);
        if (!result.ok || result.draft.format !== "skeleton") throw new Error(id);
        // Nothing the model wrote was thrown away.
        expect(result.draft.elements.length, id).toBe(rawSkeleton(text).length);
        expect(danglingEnds(result.draft.elements), id).toBe(0);
      }
    },
  );

  it("repairs the spike's v1 arrows that had no points (drawn as 100 px stubs)", () => {
    const replies = [...outputs("claude", "skeleton-v1"), ...outputs("codex", "skeleton-v1")];
    expect(replies.length).toBeGreaterThanOrEqual(20);
    let before = 0;
    for (const { id, text } of replies) {
      before += danglingEnds(rawSkeleton(text));
      const result = readDiagramReply(text);
      if (!result.ok || result.draft.format !== "skeleton") throw new Error(id);
      expect(danglingEnds(result.draft.elements), id).toBe(0);
    }
    expect(before).toBeGreaterThan(150);
  });

  it.each(["claude", "codex"])(
    "%s: Mermaid replies are recognised for the fallback path",
    (model) => {
      for (const { id, text } of outputs(model, "mermaid")) {
        const result = readDiagramReply(text);
        expect(result.ok && result.draft.format, id).toBe("mermaid");
      }
    },
  );
});

describe("readDiagramReply", () => {
  const box = (id: string, x: number) => ({
    type: "rectangle",
    id,
    x,
    y: 0,
    width: 100,
    height: 60,
    label: { text: id },
  });

  it("keeps only the fields the prompt allows", () => {
    const reply = JSON.stringify([
      { ...box("a", 0), link: "https://example.com", customData: { x: 1 } },
      box("b", 300),
      { type: "image", x: 0, y: 0, fileId: "f" },
      { type: "text", x: 0, y: 200, text: "Title", fontSize: 28 },
    ]);
    const result = readDiagramReply("```json\n" + reply + "\n```");
    if (!result.ok || result.draft.format !== "skeleton") throw new Error("not read");
    expect(result.draft.elements.map((e) => e.type)).toEqual(["rectangle", "rectangle", "text"]);
    expect(result.draft.elements[0]).not.toHaveProperty("link");
    expect(result.draft.elements[0]).not.toHaveProperty("customData");
  });

  it("draws a points-less bound arrow from edge to edge and drops one with a missing box", () => {
    const reply = JSON.stringify([
      box("a", 0),
      box("b", 300),
      { type: "arrow", x: 0, y: 0, start: { id: "a" }, end: { id: "b" } },
      { type: "arrow", x: 0, y: 0, start: { id: "a" }, end: { id: "nowhere" } },
    ]);
    const result = readDiagramReply(reply);
    if (!result.ok || result.draft.format !== "skeleton") throw new Error("not read");
    const arrows = result.draft.elements.filter((e) => e.type === "arrow");
    expect(arrows).toHaveLength(1);
    expect(arrows[0]).toMatchObject({
      x: 100,
      y: 30,
      points: [
        [0, 0],
        [200, 0],
      ],
    });
  });

  it("moves a bound end that stops short onto its box, keeping the bend", () => {
    const reply = JSON.stringify([
      box("a", 0),
      box("b", 300),
      {
        type: "arrow",
        x: 100,
        y: 30,
        points: [
          [0, 0],
          [100, 100],
          [150, 0],
        ],
        start: { id: "a" },
        end: { id: "b" },
      },
    ]);
    const result = readDiagramReply(reply);
    if (!result.ok || result.draft.format !== "skeleton") throw new Error("not read");
    const arrow = result.draft.elements.find((e) => e.type === "arrow")!;
    expect(arrow).toMatchObject({ x: 100, y: 30 });
    if (arrow.type !== "arrow") throw new Error();
    expect(arrow.points![1]).toEqual([100, 100]);
    expect(danglingEnds(result.draft.elements)).toBe(0);
  });

  it("fails on text that is not a usable skeleton, so the app can fall back to Mermaid", () => {
    expect(readDiagramReply("Sure! Here is your diagram.").ok).toBe(false);
    expect(readDiagramReply('{"type":"rectangle"}').ok).toBe(false);
    expect(readDiagramReply(JSON.stringify([box("a", 0)])).ok).toBe(false);
  });
});

describe("edgePoint", () => {
  const shape = (type: Shape["type"]): Shape => ({ type, x: 0, y: 0, width: 200, height: 100 });
  it("lands on the outline of each shape kind", () => {
    expect(edgePoint(shape("rectangle"), [500, 50])).toEqual([200, 50]);
    expect(edgePoint(shape("rectangle"), [100, -500])).toEqual([100, 0]);
    expect(edgePoint(shape("ellipse"), [100, 500])).toEqual([100, 100]);
    const [x, y] = edgePoint(shape("diamond"), [300, 150]);
    expect(Math.abs(x - 100) / 100 + Math.abs(y - 50) / 50).toBeCloseTo(1);
  });
});
