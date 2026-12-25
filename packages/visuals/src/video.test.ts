import { describe, expect, it } from "vitest";
import {
  MAX_SECONDS,
  captions,
  plan,
  readVideoReply,
  sceneAt,
  shortenRequest,
  spokenWords,
} from "./video.ts";
import { finalAnswer, fixture, read } from "./testing.ts";

const ids = ["photosynthesis", "mitosis", "newton2", "ww1", "binary-search"];
const voice = JSON.parse(read("packages/visuals/fixtures/video/voice.json")) as {
  secondsPerScene: Record<string, number[]>;
};

function script(id: string) {
  const result = readVideoReply(read(`spikes/video/outputs/h/${id}.txt`));
  if (!result.ok) throw new Error(`${id}: ${result.reason}`);
  return result.script;
}

const shortenedMitosis = () =>
  finalAnswer(fixture("packages/visuals/fixtures/codex/video-shorten.json"));

describe("recorded scene scripts", () => {
  it("all 5 spike scripts read with every element kept", () => {
    for (const id of ids) {
      const raw = JSON.parse(read(`spikes/video/outputs/h/${id}.txt`)) as {
        scenes: { elements: unknown[] }[];
      };
      const parsed = script(id);
      expect(
        parsed.scenes.map((s) => s.elements.length),
        id,
      ).toEqual(raw.scenes.map((s) => s.elements.length));
    }
  });

  it("measured with the Windows voice, 4 fit the ceiling and mitosis runs over it, as in the spike", () => {
    const totals = Object.fromEntries(
      ids.map((id) => [id, plan(script(id), voice.secondsPerScene[id]!).total]),
    );
    expect(totals.mitosis).toBeCloseTo(50.27, 1);
    expect(totals.newton2).toBeCloseTo(38.73, 1);
    for (const id of ids.filter((id) => id !== "mitosis"))
      expect(totals[id], id).toBeLessThanOrEqual(MAX_SECONDS);
  });

  it("Codex's recorded rewrite of mitosis fits the ceiling", () => {
    const result = readVideoReply(shortenedMitosis());
    if (!result.ok) throw new Error(result.reason);
    expect(result.script.scenes).toHaveLength(script("mitosis").scenes.length);
    const timeline = plan(result.script, voice.secondsPerScene["mitosis-short"]!);
    expect(timeline.total).toBeLessThanOrEqual(MAX_SECONDS);
    expect(spokenWords(result.script)).toBeLessThan(spokenWords(script("mitosis")));
  });
});

describe("plan", () => {
  const s = script("newton2");
  const speech = voice.secondsPerScene.newton2!;

  it("starts each scene after the previous narration and a short pause", () => {
    const timeline = plan(s, speech);
    expect(timeline.starts[0]).toBe(0);
    expect(timeline.starts[1]).toBeCloseTo(speech[0]! + 0.7);
    expect(sceneAt(timeline, timeline.starts[2]! + 0.01)).toMatchObject({ index: 2 });
    expect(sceneAt(timeline, timeline.total + 10).index).toBe(s.scenes.length - 1);
  });

  it("refuses a clip count that doesn't match the scenes", () => {
    expect(() => plan(s, speech.slice(1))).toThrow();
  });

  it("asks for a shorter script with a word target scaled to 42 s", () => {
    const m = script("mitosis");
    const request = shortenRequest("The stages of mitosis", m, 50.27);
    expect(request).toContain("runs 50.3 seconds");
    expect(request).toContain(`about ${Math.floor((spokenWords(m) * 42) / 50.27)} spoken words`);
    expect(request).toContain(JSON.stringify(m));
  });

  it("writes one caption cue per scene while its narration plays", () => {
    const timeline = plan(s, speech);
    const vtt = captions(s, timeline);
    expect(vtt.startsWith("WEBVTT\n\n1\n00:00:00.000 --> ")).toBe(true);
    expect(vtt.match(/-->/g)).toHaveLength(s.scenes.length);
    expect(vtt).toContain(s.scenes.at(-1)!.narration);
  });
});

describe("readVideoReply", () => {
  it("rejects replies a renderer can't play", () => {
    expect(readVideoReply("Here is a script!").ok).toBe(false);
    expect(readVideoReply(JSON.stringify({ title: "x", scenes: [] })).ok).toBe(false);
    expect(readVideoReply(JSON.stringify({ scenes: [{ narration: " ", elements: [] }] })).ok).toBe(
      false,
    );
  });

  it("drops element kinds it doesn't know and tolerates one fence", () => {
    const reply = JSON.stringify({
      title: "T",
      background: "#000000",
      scenes: [
        {
          narration: "Hi.",
          elements: [
            { type: "image", src: "x" },
            { type: "text", text: "Hi", x: 1, y: 2, size: 40 },
          ],
        },
      ],
    });
    const result = readVideoReply("```json\n" + reply + "\n```");
    expect(result.ok && result.script.scenes[0]!.elements.map((e) => e.type)).toEqual(["text"]);
  });
});
