import { describe, expect, it } from "vitest";
import { explainDemo, lessons, sampleIds } from "./demo";
import { explanationSchema, models } from "./index";

describe.each(sampleIds)("%s lesson", (id) => {
  const lesson = lessons[id];
  it("links the initial question to the annotated image", () => {
    const initial = explainDemo(lesson.question, id);
    expect(initial).toEqual(lesson.explanation);
    expect(initial.annotations.some((mark) => mark.type === "pointer")).toBe(true);
  });
  it("offers a distinct follow-up", () => {
    const next = explainDemo(lesson.followUp, id);
    expect(next.answer).not.toBe(lesson.explanation.answer);
    expect(explainDemo(lesson.followUp.toUpperCase(), id)).toEqual(next);
  });
  it("uses the same constraints as a provider for every answer", () => {
    for (const explanation of [lesson.explanation, ...lesson.variations.map((v) => v[1])]) {
      expect(explanationSchema.parse(explanation)).toEqual(explanation);
    }
  });
});

it.each(models)("can teach %s without sending a screenshot", (name) => {
  const result = explainDemo("Show me a " + name);
  expect(explanationSchema.parse(result).annotations).toContainEqual(
    expect.objectContaining({ type: "model3d", model: name }),
  );
});
it.each([
  { x: 0, y: 0 },
  { x: 1, y: 1 },
  { x: 0.5, y: 0.05 },
  { x: 0.5, y: 0.5 },
])("keeps a marked spot in bounds at $x,$y", (point) => {
  const reply = explanationSchema.parse(explainDemo("explain this", undefined, point));
  expect(reply.answer).toContain("can’t read");
  expect(reply.annotations).toContainEqual({ type: "pointer", ...point });
  const box = reply.annotations.find((mark) => mark.type === "box")!;
  expect(point.x).toBeGreaterThanOrEqual(box.x);
  expect(point.x).toBeLessThanOrEqual(box.x + box.width);
  expect(point.y).toBeGreaterThanOrEqual(box.y);
  expect(point.y).toBeLessThanOrEqual(box.y + box.height);
});
it("doesn't apply sample positions to an uploaded image", () => {
  expect(explainDemo("Earth's layers").annotations).toEqual([
    expect.objectContaining({ type: "model3d" }),
  ]);
});
