import { describe, expect, it } from "vitest";
import { decodeWav, encodeWav, mix, seconds } from "./wav.ts";

describe("wav", () => {
  it("reads back what it writes", () => {
    const samples = Float32Array.from({ length: 2205 }, (_, i) => Math.sin(i / 10) * 0.5);
    const pcm = decodeWav(encodeWav({ sampleRate: 22050, samples }));
    expect(pcm.sampleRate).toBe(22050);
    expect(seconds(pcm)).toBeCloseTo(0.1);
    pcm.samples.forEach((s, i) => expect(s).toBeCloseTo(samples[i]!, 3));
  });

  it("rejects bytes that are not a WAV", () => {
    expect(() => decodeWav(new TextEncoder().encode("not audio at all"))).toThrow();
  });

  it("places each clip at its scene start, resampled", () => {
    const one = { sampleRate: 1000, samples: new Float32Array(1000).fill(0.5) };
    const track = mix([one, one], [0, 2], 4, 2000);
    expect(track).toHaveLength(8000);
    expect(track[1000]).toBeCloseTo(0.5);
    expect(track[3000]).toBe(0);
    expect(track[4500]).toBeCloseTo(0.5);
    expect(track[7000]).toBe(0);
  });
});
