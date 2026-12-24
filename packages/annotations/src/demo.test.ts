import { describe, expect, it } from "vitest";
import { explainDemo, lessons, nextDemoQuestion, sampleIds } from "./demo";
import { explanationSchema, models } from "./index";

describe.each(sampleIds)("%s lesson", (id) => {
  const lesson = lessons[id];
  it("links the initial question to the annotated image", () => {
    const initial = explainDemo(lesson.question, id);
    expect(initial).toEqual(lesson.explanation);
    expect(initial.annotations.some((mark) => mark.type === "pointer")).toBe(true);
  });
  it("walks through each topic once before returning to the opening question", () => {
    let current = lesson.question;
    const answers = new Set([lesson.explanation.answer]);
    for (const topic of lesson.followUps) {
      current = nextDemoQuestion(id, current);
      expect(current).toBe(topic.question);
      expect(explainDemo(current.toUpperCase(), id)).toEqual(topic.explanation);
      answers.add(topic.explanation.answer);
    }
    expect(answers.size).toEqual(lesson.followUps.length + 1);
    expect(answers.size).toBeGreaterThanOrEqual(4);
    expect(nextDemoQuestion(id, current)).toBe(lesson.question);
  });
  it("uses the same constraints as a provider for every answer", () => {
    for (const explanation of [lesson.explanation, ...lesson.followUps.map((v) => v.explanation)]) {
      expect(explanationSchema.parse(explanation)).toEqual(explanation);
    }
  });
  it("does not label unrelated questions with the first answer", () => {
    const reply = explainDemo("Who composed the Moonlight Sonata?", id);
    expect(reply.answer).toContain("Demo mode");
    expect(reply.answer).toContain(lesson.title);
    expect(reply.annotations).toEqual([]);
  });
});

it("distinguishes a question about the inner core from one about the outer core", () => {
  expect(explainDemo("Why isn't the inner core liquid?", "science")).toEqual(
    lessons.science.explanation,
  );
  expect(explainDemo("Is the outer core hot?", "science").answer).toMatch(/magnetic field/);
  expect(explainDemo("How do we know the center is solid?", "science").answer).toMatch(
    /seismic waves/i,
  );
});

it("recognizes a typed variation and suggests the next topic", () => {
  const question = "Can you explain my parabola's minimum?";
  expect(explainDemo(question, "math").answer).toContain("vertex");
  expect(nextDemoQuestion("math", question)).toBe("How do I factor it?");
});

it("can explain the Earth model in a different lesson without marking the graph", () => {
  expect(explainDemo("Show me Earth in 3D", "math").annotations).toEqual([
    expect.objectContaining({ type: "model3d", model: "earth" }),
  ]);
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
