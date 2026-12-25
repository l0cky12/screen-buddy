import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { MAX_FILE_BYTES, MAX_TEXT_CHARS, newTopic } from "./index.ts";
import { imageSize, ingestFile, ingestText, limitsInWords, pdfPageCount, sniff } from "./ingest.ts";
import { memoryFileSystem } from "./memory.ts";
import { createWorkspaceStore } from "./store.ts";

async function picture(format: "png" | "jpeg" | "webp", options: object = {}) {
  const image = sharp({
    create: { width: 37, height: 21, channels: 3, background: { r: 200, g: 120, b: 40 } },
  });
  return new Uint8Array(await image.toFormat(format, options).toBuffer());
}

function pdf(pages: number, compressed = false) {
  const kids = Array.from({ length: pages }, (_, i) => `${i + 3} 0 R`).join(" ");
  const page = compressed ? "" : "<< /Type /Page /Parent 2 0 R >>\n".repeat(pages);
  return new TextEncoder().encode(
    `%PDF-1.7\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [${kids}] /Count ${pages} >> endobj\n${page}%%EOF`,
  );
}

function file(name: string, bytes: Uint8Array, type = "") {
  return {
    name,
    type,
    size: bytes.byteLength,
    arrayBuffer: async () => bytes.slice().buffer as ArrayBuffer,
  };
}

async function setup() {
  const store = createWorkspaceStore(memoryFileSystem());
  const topic = newTopic("Cell biology");
  await store.writeTopic(topic);
  return { store, topic };
}

describe("reading files", () => {
  it("knows a file by its bytes, not its name", async () => {
    expect(sniff(await picture("png"))).toBe("image/png");
    expect(sniff(await picture("jpeg"))).toBe("image/jpeg");
    expect(sniff(await picture("webp"))).toBe("image/webp");
    expect(sniff(pdf(1))).toBe("application/pdf");
    expect(sniff(new TextEncoder().encode("MZ\x90\x00"))).toBeNull();
  });

  it.each([
    ["png", {}],
    ["jpeg", {}],
    ["jpeg", { progressive: true }],
    ["webp", {}],
    ["webp", { lossless: true }],
  ] as const)("reads the size of a %s %j", async (format, options) => {
    const bytes = await picture(format, options);
    expect(imageSize(bytes, sniff(bytes) as "image/png")).toEqual({ width: 37, height: 21 });
  });

  it("reads the size of an extended WebP and refuses a cut-off header", async () => {
    const withAlpha = new Uint8Array(
      await sharp({
        create: {
          width: 300,
          height: 2,
          channels: 4,
          background: { r: 0, g: 0, b: 0, alpha: 0.5 },
        },
      })
        .webp({ lossless: false })
        .toBuffer(),
    );
    expect(imageSize(withAlpha, "image/webp")).toEqual({ width: 300, height: 2 });
    const png = await picture("png");
    expect(imageSize(png.subarray(0, 18), "image/png")).toBeNull();
    expect(imageSize((await picture("jpeg")).subarray(0, 30), "image/jpeg")).toBeNull();
  });

  it("counts PDF pages from page objects or the page tree", () => {
    expect(pdfPageCount(pdf(3))).toBe(3);
    expect(pdfPageCount(pdf(12, true))).toBe(12);
    expect(pdfPageCount(new TextEncoder().encode("%PDF-1.4\n%%EOF"))).toBe(1);
  });

  it("states the limits in plain words", () => {
    expect(limitsInWords).toBe(
      "Files can be up to 50 MB. Pasted text can be up to 500,000 characters.",
    );
  });
});

describe("adding sources to a topic", () => {
  it("adds a PDF, a photo and a text file, and stores the bytes", async () => {
    const { store, topic } = await setup();
    const png = await picture("png");
    const results = [
      await ingestFile(store, topic.id, file("quiz.pdf", pdf(2), "application/pdf")),
      await ingestFile(store, topic.id, file("whiteboard.png", png, "image/png")),
      await ingestFile(store, topic.id, file("lecture 4.md", new TextEncoder().encode("# ATP"))),
    ];
    expect(results.map((r) => r.ok)).toEqual([true, true, true]);
    const saved = (await store.readTopic(topic.id))!;
    expect(saved.sources).toMatchObject([
      { kind: "pdf", title: "quiz.pdf", pageCount: 2 },
      { kind: "image", title: "whiteboard.png", width: 37, height: 21 },
      { kind: "note", title: "lecture 4", markdown: "# ATP" },
    ]);
    const photo = saved.sources[1]!;
    if (photo.kind !== "image") throw new Error("fixture");
    expect(Array.from(await store.readFile(topic.id, photo.file))).toEqual(Array.from(png));
  });

  it("trusts the bytes over a wrong name", async () => {
    const { store, topic } = await setup();
    const result = await ingestFile(store, topic.id, file("photo.png", await picture("jpeg")));
    expect(result).toMatchObject({
      ok: true,
      source: { kind: "image", file: { mediaType: "image/jpeg" } },
    });
  });

  it("refuses files it cannot use, in plain words, without touching the topic", async () => {
    const { store, topic } = await setup();
    const huge = { ...file("scan.pdf", pdf(1)), size: MAX_FILE_BYTES + 1 };
    const broken = (await picture("png")).slice(0, 20);
    const problems = await Promise.all([
      ingestFile(store, topic.id, file("setup.exe", new TextEncoder().encode("MZ"))),
      ingestFile(store, topic.id, file("empty.pdf", new Uint8Array())),
      ingestFile(store, topic.id, huge),
      ingestFile(store, topic.id, file("cat.png", broken)),
    ]);
    expect(problems.map((p) => (p.ok ? "added" : p.problem))).toEqual([
      `Screen Buddy can't open "setup.exe". Try a PDF, a photo (PNG, JPG or WebP) or a text file.`,
      `"empty.pdf" is empty.`,
      `"scan.pdf" is too big. Files can be up to 50 MB.`,
      `"cat.png" looks damaged, so Screen Buddy couldn't open it.`,
    ]);
    expect((await store.readTopic(topic.id))!.sources).toEqual([]);
  });

  it("adds pasted text titled by its first line and refuses empty or huge text", async () => {
    const { store, topic } = await setup();
    const result = await ingestText(store, topic.id, "\n  Mitochondria notes\nThey make ATP.");
    expect(result).toMatchObject({
      ok: true,
      source: { kind: "text", title: "Mitochondria notes" },
    });
    const long = await ingestText(store, topic.id, `${"abcd ".repeat(30)}\nmore`);
    expect(long.ok && long.source.title).toBe(`${"abcd ".repeat(11)}ab...`);
    expect(await ingestText(store, topic.id, "   ")).toEqual({
      ok: false,
      problem: "There's no text to add yet.",
    });
    expect(await ingestText(store, topic.id, "x".repeat(MAX_TEXT_CHARS + 1))).toEqual({
      ok: false,
      problem: "That text is too long. Text can be up to 500,000 characters.",
    });
  });
});
