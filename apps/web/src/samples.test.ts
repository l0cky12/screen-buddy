import { fileURLToPath } from "node:url";
import { it, expect } from "vitest";
import sharp from "sharp";
import { lessons, sampleIds, type SampleId } from "@screen-buddy/annotations/demo";

const path = (id: SampleId) =>
  fileURLToPath(new URL(`../public/samples/${id}.webp`, import.meta.url));

it.each(sampleIds)("%s matches the native lesson aspect ratio", async (id) => {
  const { width, height } = await sharp(path(id)).metadata();
  expect([width, height]).toEqual([1440, 900]);
});

it("the science circle covers the yellow inner core", async () => {
  const circle = lessons.science.explanation.annotations.find((ann) => ann.type === "circle")!;
  const [red, green, blue] = await sharp(path("science"))
    .extract({
      left: Math.round(circle.x * 1440) - 24,
      top: Math.round(circle.y * 900) - 24,
      width: 12,
      height: 12,
    })
    .resize(1, 1)
    .raw()
    .toBuffer();
  expect(red).toBeGreaterThan(230);
  expect(green).toBeGreaterThan(185);
  expect(blue).toBeLessThan(225);
});

it("both root circles land on the plotted purple points", async () => {
  const dots = lessons.math.explanation.annotations.filter((ann) => ann.type === "circle");
  expect(dots).toHaveLength(2);
  for (const dot of dots) {
    const [red, green, blue] = await sharp(path("math"))
      .extract({
        left: Math.round(dot.x * 1440),
        top: Math.round(dot.y * 900),
        width: 1,
        height: 1,
      })
      .raw()
      .toBuffer();
    expect(blue).toBeGreaterThan(160);
    expect(red).toBeLessThan(140);
    expect(green).toBeLessThan(140);
  }
});
