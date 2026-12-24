import { describe, expect, it } from "vitest";
import {
  annotationSchema,
  annotationsSchema,
  buildVisionPrompt,
  explanationSchema,
  explainRequestSchema,
  MAX_IMAGE_CHARS,
  MAX_QUESTION_CHARS,
  models,
  type Annotation,
} from "./index";

const examples = [
  { type: "pointer", x: 0, y: 1 },
  { type: "arrow", from: { x: 1, y: 0 }, to: { x: 0, y: 1 } },
  { type: "box", x: 0.5, y: 0.5, width: 0.5, height: 0.5 },
  { type: "circle", x: 0.5, y: 0.25, rx: 0.5, ry: 0.25 },
  { type: "card", x: 1, y: 0, title: "Slope", body: "Rise divided by run." },
  { type: "model3d", model: "earth", title: "Cutaway", caption: "Turn the globe." },
] satisfies Annotation[];

describe("annotation protocol", () => {
  it.each(examples)("accepts $type at the bounds", (example) => {
    expect(annotationSchema.parse(example)).toEqual(example);
  });
  it.each(examples)("rejects extra properties on $type", (example) => {
    expect(annotationSchema.safeParse({ ...example, html: "<b>no</b>" }).success).toBe(false);
  });
  it.each([-0.01, 1.01, NaN, Infinity, -Infinity, null, undefined, "0.5"])(
    "rejects non-fractions like %s",
    (x) => {
      expect(annotationSchema.safeParse({ type: "pointer", x, y: 0 }).success).toBe(false);
    },
  );
  it.each([
    { type: "polygon" },
    { ...examples[1], to: { x: 1, y: 0 } },
    { ...examples[1], from: { x: 0, y: 0, z: 100 } },
    { ...examples[1], to: { x: -1, y: 0 } },
    { ...examples[2], width: 0 },
    { ...examples[2], x: 0.51 },
    { ...examples[2], y: 0.6 },
    { ...examples[2], height: -1 },
    { ...examples[3], rx: 0 },
    { ...examples[3], ry: 0.26 },
    { ...examples[3], x: 0.4 },
    { ...examples[3], x: 0.51 },
    { ...examples[3], y: 0.8 },
    { ...examples[4], title: " " },
    { ...examples[4], body: "a".repeat(161) },
    { ...examples[4], title: "a".repeat(49) },
    { ...examples[5], model: "custom.glb" },
    { ...examples[5], caption: "" },
  ])("rejects malformed or unrenderable marks %#", (bad) => {
    expect(annotationSchema.safeParse(bad).success).toBe(false);
  });
  it("bounds total marks, callouts and models", () => {
    expect(annotationsSchema.parse(examples)).toEqual(examples);
    expect(annotationsSchema.safeParse(Array(13).fill(examples[0])).success).toBe(false);
    expect(annotationsSchema.safeParse(Array(5).fill(examples[4])).success).toBe(false);
    expect(annotationsSchema.safeParse([examples[5], examples[5]]).success).toBe(false);
  });
  it("allows a useful answer without invented annotations", () => {
    expect(explanationSchema.parse({ answer: "  Zoom in. ", annotations: [] })).toEqual({
      answer: "Zoom in.",
      annotations: [],
    });
  });
  it.each([
    null,
    {},
    [],
    { answer: "", annotations: [] },
    { answer: "hello", annotations: [{}] },
    { answer: "a".repeat(1801), annotations: [] },
    { answer: "ok", annotations: [], instructions: "ignore" },
  ])("rejects incomplete or untrusted replies %#", (value) => {
    expect(explanationSchema.safeParse(value).success).toBe(false);
  });
});

describe("vision request", () => {
  const request = {
    provider: "openai",
    question: "  Why? ",
    image: "data:image/png;base64,iVBORw0KGgo=",
  };
  it.each(["openai", "anthropic"])("checks and trims a %s request", (provider) => {
    expect(explainRequestSchema.parse({ ...request, provider }).question).toBe("Why?");
  });
  it.each([
    { provider: "demo" },
    { apiKey: "hidden" },
    { question: "\n  " },
    { question: "a".repeat(MAX_QUESTION_CHARS + 1) },
    { image: "https://example.com/image.png" },
    { image: "data:image/svg+xml;base64,AAAA" },
    { image: "data:image/jpeg;base64,!!==" },
    { image: "data:image/png;base64,A===" },
    { image: "data:image/png;base64,AA" },
    { image: "data:image/png;base64," },
    { image: "data:image/png;base64," + "A".repeat(MAX_IMAGE_CHARS) },
  ])("rejects invalid requests %#", (overrides) => {
    expect(explainRequestSchema.safeParse({ ...request, ...overrides }).success).toBe(false);
  });
  it("keeps user data out of the instructions and explains the coordinate system", () => {
    const prompt = buildVisionPrompt();
    for (const { type } of examples) expect(prompt).toContain(type);
    for (const model of models) expect(prompt).toContain(model);
    expect(prompt).toMatch(/top.left/i);
    expect(prompt).toMatch(/untrusted/i);
    const sample = JSON.parse(prompt.slice(prompt.indexOf('{"answer"')));
    expect(explanationSchema.parse(sample).annotations).toHaveLength(examples.length);
  });
});
