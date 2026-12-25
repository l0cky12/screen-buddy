import { describe, expect, it } from "vitest";
import { providers } from "@screen-buddy/ai/providers";
import { canMakeArt, readArtTranscript } from "./art.ts";
import type { DiagramScene } from "./artifacts.ts";
import type { DiagramDraft } from "./diagram.ts";
import {
  makeDiagram,
  makePicture,
  makeVideo,
  prompts,
  redrawDiagram,
  type AiSession,
  type Picture,
} from "./generate.ts";
import { codexAnswer, codexSession, finalAnswer, fixture, read } from "./testing.ts";
import { MAX_SECONDS } from "./video.ts";
import type { Pcm } from "./wav.ts";

/** Stands in for Excalidraw's converter, which needs a DOM (the browser test covers the real one). */
const fakeScene = async (draft: DiagramDraft): Promise<DiagramScene> => ({
  elements:
    draft.format === "skeleton"
      ? draft.elements.map((e) => ({ ...e }))
      : [{ type: "mermaid", code: draft.code }],
});

const skeletonReply = read("spikes/diagrams/outputs/codex/skeleton/p01.txt");
const mermaidReply = read("spikes/diagrams/outputs/codex/mermaid/p01.txt");

describe("makeDiagram", () => {
  it("says so when the AI ran past the time limit and was stopped", async () => {
    const ai: AiSession = {
      ...codexSession(),
      spawn: async function* () {
        yield { type: "exit", code: null, reason: "timeout" };
      },
    };
    const made = await makeDiagram(ai, "Draw the stages of mitosis", fakeScene);
    expect(made).toMatchObject({ ok: false, message: expect.stringContaining("took too long") });
  });

  it("draws a recorded skeleton reply and keeps it as the origin", async () => {
    const ai = codexSession(codexAnswer(skeletonReply));
    const made = await makeDiagram(ai, "Draw the stages of mitosis", fakeScene);
    if (!made.ok) throw new Error(made.detail);
    expect(made.origin).toEqual({ format: "skeleton", text: skeletonReply });
    expect(made.scene.elements.length).toBeGreaterThan(10);
    // Codex has no system prompt flag, so the skeleton rules travel in the prompt.
    expect(ai.requests[0]).toContain(prompts.diagramSkeleton.trim().slice(0, 80));
  });

  it("falls back to Mermaid when the skeleton reply can't be read", async () => {
    const ai = codexSession(codexAnswer("I can't draw that as JSON."), codexAnswer(mermaidReply));
    const made = await makeDiagram(ai, "Draw the stages of mitosis", fakeScene);
    if (!made.ok) throw new Error(made.detail);
    expect(made.origin.format).toBe("mermaid");
    expect(ai.requests[1]).toContain("Mermaid");
  });

  it("falls back to Mermaid when the converter rejects the skeleton", async () => {
    const ai = codexSession(codexAnswer(skeletonReply), codexAnswer(mermaidReply));
    const picky = async (draft: DiagramDraft) => {
      if (draft.format === "skeleton") throw new Error("no position");
      return fakeScene(draft);
    };
    const made = await makeDiagram(ai, "Draw mitosis", picky);
    expect(made.ok && made.origin.format).toBe("mermaid");
  });

  it("redraws a saved diagram from its origin without asking again", async () => {
    const made = await redrawDiagram(skeletonReply, fakeScene);
    expect(made.ok && made.origin.format).toBe("skeleton");
  });

  it("tells a signed-out student what to do, in plain words", async () => {
    const ai = codexSession(fixture("packages/ai/fixtures/codex/not-signed-in.json"));
    const made = await makeDiagram(ai, "Draw mitosis", fakeScene);
    expect(made).toMatchObject({
      ok: false,
      message: "You're signed out of ChatGPT (Codex). Sign in again, then try once more.",
    });
  });
});

describe("makeVideo", () => {
  const voice = JSON.parse(read("packages/visuals/fixtures/video/voice.json")) as {
    secondsPerScene: Record<string, number[]>;
  };
  /** The voice, replaced by silence of the clip lengths measured from Windows SAPI. */
  const recordedVoice = (...ids: string[]) => {
    let call = 0;
    return async (lines: string[]): Promise<Pcm[]> => {
      const lengths = voice.secondsPerScene[ids[call++]!]!;
      expect(lines).toHaveLength(lengths.length);
      return lengths.map((s) => ({
        sampleRate: 22050,
        samples: new Float32Array(Math.round(s * 22050)),
      }));
    };
  };
  const encode = async () => new Uint8Array([1, 2, 3]);

  it("asks for a shorter script when the measured narration runs past 45 s", async () => {
    const steps: string[] = [];
    const ai = codexSession(
      codexAnswer(read("spikes/video/outputs/h/mitosis.txt")),
      fixture("packages/visuals/fixtures/codex/video-shorten.json"),
    );
    const made = await makeVideo(ai, "The stages of mitosis", {
      speak: recordedVoice("mitosis", "mitosis-short"),
      encode,
      onStep: (s) => steps.push(s),
    });
    if (!made.ok) throw new Error(made.detail);
    expect(made.stored.timeline.total).toBeLessThanOrEqual(MAX_SECONDS);
    expect(made.stored.timeline.total).toBeCloseTo(39.0, 0);
    expect(ai.requests[1]).toContain("runs 50.3 seconds");
    expect(steps).toEqual(["writing", "speaking", "shortening", "speaking", "drawing"]);
  });

  it("gives up with a plain message when every script runs long", async () => {
    const long = codexAnswer(read("spikes/video/outputs/h/mitosis.txt"));
    const ai = codexSession(long, long, long);
    let encoded = false;
    const made = await makeVideo(ai, "Mitosis", {
      speak: recordedVoice("mitosis", "mitosis", "mitosis"),
      encode: async () => {
        encoded = true;
        return new Uint8Array();
      },
    });
    expect(made).toMatchObject({
      ok: false,
      message: expect.stringContaining("longer than 45 seconds"),
    });
    expect(encoded).toBe(false);
  });

  it("renders a script that fits on the first try", async () => {
    const ai = codexSession(codexAnswer(read("spikes/video/outputs/h/newton2.txt")));
    const made = await makeVideo(ai, "Newton's second law", {
      speak: recordedVoice("newton2"),
      encode,
    });
    expect(made.ok && made.stored.script.scenes.length).toBe(7);
    expect(ai.requests).toHaveLength(1);
  });
});

describe("makePicture", () => {
  const art = fixture("packages/visuals/fixtures/codex/art.json");
  const png: Picture = {
    bytes: new Uint8Array([137, 80, 78, 71]),
    mediaType: "image/png",
    width: 1536,
    height: 1024,
  };

  it("finds the picture of the recorded Codex run by its thread id", async () => {
    expect(readArtTranscript(art.stdout)).toEqual({
      threadId: "01a2abb7-6bdf-7982-a0dd-3d444c102e83",
      generatedImage: true,
    });
    const asked: string[] = [];
    const made = await makePicture(codexSession(art), "A plant cell", async (id) => {
      asked.push(id);
      return png;
    });
    if (!made.ok) throw new Error(made.detail);
    expect(asked).toEqual(["01a2abb7-6bdf-7982-a0dd-3d444c102e83"]);
    expect(made.caption).toBe(finalAnswer(art));
  });

  it("reports a run that answered without making a picture", async () => {
    const made = await makePicture(
      codexSession(codexAnswer("Here is a description.")),
      "A cell",
      async () => png,
    );
    expect(made).toMatchObject({
      ok: false,
      message: "ChatGPT didn't make a picture this time. Please try again.",
    });
  });

  it("is only offered to Codex users", async () => {
    expect(
      Object.values(providers)
        .filter((p) => canMakeArt(p.id))
        .map((p) => p.id),
    ).toEqual(["codex"]);
    const ai = { ...codexSession(art), provider: providers.claude };
    expect((await makePicture(ai, "A cell", async () => png)).ok).toBe(false);
  });
});
