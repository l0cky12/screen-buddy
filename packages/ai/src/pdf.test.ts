import { describe, expect, it } from "vitest";
import { nodePdfReader } from "./node-pdf.ts";
import { PDF_LIMITS, pdfAttachments } from "./pdf.ts";
import { samplePdf } from "./sample-pdf.ts";

const quiz = samplePdf("Mitochondria are the site of cellular respiration.");

describe("pdfjsReader", () => {
  it("reads the text of a real PDF", async () => {
    const pages = await nodePdfReader(false)(quiz);
    expect(pages).toEqual([{ text: "Mitochondria are the site of cellular respiration." }]);
  });

  it("draws a PNG picture of each page when given a canvas", async () => {
    const [page] = await nodePdfReader()(quiz);
    expect(page?.image?.mediaType).toBe("image/png");
    expect([...page!.image!.bytes.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(page!.image!.bytes.length).toBeGreaterThan(1000);
  });

  it("rejects bytes that are not a PDF", async () => {
    await expect(nodePdfReader(false)(new TextEncoder().encode("hello"))).rejects.toThrow();
  });
});

describe("pdfAttachments", () => {
  const picture = { mediaType: "image/png" as const, bytes: new Uint8Array([1]) };

  it("puts every page's text in one source, then one picture per drawn page", () => {
    const out = pdfAttachments("Lab 2.pdf", [{ text: "One", image: picture }, { text: "" }]);
    expect(out.map((a) => [a.kind, a.name])).toEqual([
      ["text", "Lab 2.pdf"],
      ["image", "Lab-2-page-1.png"],
    ]);
    const text = out[0]?.kind === "text" ? out[0].text : "";
    expect(text).toContain("(2 pages). A picture of the first page is attached");
    expect(text).toContain("[Page 1]\nOne\n\n[Page 2]\n(no text on this page)");
  });

  it("cuts very long text and says so", () => {
    const pages = Array.from({ length: 30 }, () => ({ text: "x".repeat(5000) }));
    const [source] = pdfAttachments("big.pdf", pages);
    const text = source?.kind === "text" ? source.text : "";
    expect(text.length).toBeLessThan(PDF_LIMITS.textChars + 500);
    expect(text).toMatch(/cut to keep the request short/);
  });
});
