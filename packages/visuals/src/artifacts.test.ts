import { describe, expect, it } from "vitest";
import { newTopic } from "@screen-buddy/workspace";
import { memoryFileSystem } from "@screen-buddy/workspace/memory";
import { createWorkspaceStore } from "@screen-buddy/workspace/store";
import { replaceDiagram, saveDiagram, savePicture, saveVideo, titleFrom } from "./artifacts.ts";
import { plan, readVideoReply } from "./video.ts";
import { read } from "./testing.ts";

async function setup() {
  const store = createWorkspaceStore(memoryFileSystem());
  const topic = newTopic("Biology");
  await store.writeTopic(topic);
  return { store, id: topic.id };
}

describe("saving visuals", () => {
  it("keeps a diagram's scene and origin, and replaces them in place", async () => {
    const { store, id } = await setup();
    const scene = { elements: [{ type: "rectangle", x: 0, y: 0 }] };
    const origin = { format: "skeleton" as const, text: "[...]" };
    const saved = await saveDiagram(store, id, { title: "Mitosis", scene, origin, sourceIds: [] });
    await replaceDiagram(store, id, saved.id, {
      scene: { elements: [] },
      origin: { format: "mermaid", text: "flowchart TD" },
    });
    const topic = (await store.readTopic(id))!;
    expect(topic.artifacts).toHaveLength(1);
    expect(topic.artifacts[0]).toMatchObject({
      id: saved.id,
      title: "Mitosis",
      origin: { format: "mermaid" },
    });
  });

  it("stores the video file and its script, and file cleanup keeps both files", async () => {
    const { store, id } = await setup();
    const result = readVideoReply(read("spikes/video/outputs/h/newton2.txt"));
    if (!result.ok) throw new Error(result.reason);
    const timeline = plan(
      result.script,
      result.script.scenes.map(() => 5),
    );
    const video = await saveVideo(store, id, {
      title: "Newton",
      bytes: new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]),
      stored: { version: 1, script: result.script, timeline },
      sourceIds: [],
    });
    const picture = await savePicture(store, id, {
      title: "Picture: plant cell",
      bytes: new Uint8Array([137, 80, 78, 71]),
      mediaType: "image/png",
      width: 1536,
      height: 1024,
    });
    expect(video.durationMs).toBe(Math.round(timeline.total * 1000));
    expect(JSON.parse(video.script)).toMatchObject({
      version: 1,
      timeline: { total: timeline.total },
    });
    expect(await store.removeUnusedFiles(id)).toEqual([]);
    expect(await store.readFile(id, picture.file)).toHaveLength(4);
    expect((await store.readTopic(id))!.sources[0]).toMatchObject({ kind: "image", width: 1536 });
  });

  it("makes a one-line title of at most 120 characters", () => {
    expect(titleFrom("  Draw\nthe Krebs cycle  ", "Diagram")).toBe("Draw the Krebs cycle");
    expect(titleFrom("x".repeat(300), "Diagram")).toHaveLength(120);
    expect(titleFrom("   ", "Diagram")).toBe("Diagram");
  });
});
