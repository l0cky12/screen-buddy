import { expect, it } from "vitest";
import { renderEarth, type Texture } from "./earth";

const map: Texture = { width: 1, height: 1, data: new Uint8ClampedArray([0, 84, 157, 255]) };

function frame() {
  return { width: 101, height: 101, data: new Uint8ClampedArray(101 * 101 * 4) };
}

it("draws the inner core over the cut and keeps the exterior transparent", () => {
  const output = frame();
  renderEarth(output, map);
  function pixel(x: number, y: number) {
    const start = 4 * (y * output.width + x);
    return Array.from(output.data.slice(start, start + 4));
  }
  expect(pixel(0, 0)).toEqual([0, 0, 0, 0]);
  expect(pixel(50, 50)).toEqual([255, 253, 186, 255]);
  expect(pixel(85, 50)[0]).toBeGreaterThan(180);
  expect(pixel(16, 50)[0]).toBeLessThan(40);
});

it("changes visible surfaces on rotation and restores the original orientation", () => {
  const output = frame();
  renderEarth(output, map);
  const original = output.data.slice();
  renderEarth(output, map, { yaw: Math.PI, pitch: 0 });
  expect(output.data[4 * (50 * 101 + 50)]).toBe(0);
  expect(output.data).not.toEqual(original);
  renderEarth(output, map);
  expect(output.data).toEqual(original);
});

it("can see through the empty wedge when the camera is above a pole", () => {
  const output = frame();
  renderEarth(output, map, { yaw: Math.PI / 4, pitch: Math.PI / 2 });
  expect(output.data[4 * (80 * 101 + 51) + 3]).toBe(0);
});

it("wraps western longitudes within the same map row", () => {
  // At this angle the center ray passes west of the texture's left edge.
  // The last texel on the equator is red. The row above it is blue.
  const bands: Texture = {
    width: 4,
    height: 3,
    data: new Uint8ClampedArray(4 * 3 * 4),
  };
  bands.data[(4 + 3) * 4] = 170;
  bands.data[3 * 4 + 2] = 190;
  const output = frame();
  renderEarth(output, bands, { yaw: -0.9 * Math.PI, pitch: 0 });
  const i = (50 * 101 + 50) * 4;
  expect(output.data[i]).toBeGreaterThan(150);
  expect(output.data[i + 2]).toBeLessThan(20);
});
