/** PCM WAV in and out. The native voice (src-tauri/src/visuals.rs) returns one WAV per line. */

export type Pcm = { sampleRate: number; samples: Float32Array };

/** Reads 8, 16, 24 or 32-bit integer PCM, or 32-bit float, mixing channels down to mono. */
export function decodeWav(bytes: Uint8Array): Pcm {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (bytes.byteLength < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE")
    throw new Error("The voice clip is not a WAV file.");
  let format = 0;
  let channels = 0;
  let sampleRate = 0;
  let bits = 0;
  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const id = tag(offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === "fmt ") {
      format = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      bits = view.getUint16(body + 14, true);
      if (format === 0xfffe) format = view.getUint16(body + 24, true);
    } else if (id === "data") {
      if (!channels || !sampleRate) break;
      const width = bits / 8;
      const frames = Math.floor(Math.min(size, bytes.byteLength - body) / (width * channels));
      const samples = new Float32Array(frames);
      const read = (at: number): number => {
        if (format === 3 && bits === 32) return view.getFloat32(at, true);
        if (format !== 1) throw new Error(`Unsupported WAV format ${format}.`);
        if (bits === 8) return (view.getUint8(at) - 128) / 128;
        if (bits === 16) return view.getInt16(at, true) / 32768;
        if (bits === 24) return ((view.getInt8(at + 2) << 16) | view.getUint16(at, true)) / 8388608;
        if (bits === 32) return view.getInt32(at, true) / 2147483648;
        throw new Error(`Unsupported WAV sample size ${bits}.`);
      };
      for (let f = 0; f < frames; f++) {
        let sum = 0;
        for (let c = 0; c < channels; c++) sum += read(body + (f * channels + c) * width);
        samples[f] = sum / channels;
      }
      return { sampleRate, samples };
    }
    offset = body + size + (size % 2);
  }
  throw new Error("The voice clip has no audio.");
}

/** 16-bit mono PCM WAV. Used by tests and fixtures to stand in for the native voice. */
export function encodeWav({ sampleRate, samples }: Pcm): Uint8Array {
  const out = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(out.buffer);
  const ascii = (at: number, s: string) =>
    [...s].forEach((c, i) => (out[at + i] = c.charCodeAt(0)));
  ascii(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 32767, true));
  return out;
}

export const seconds = (pcm: Pcm) => pcm.samples.length / pcm.sampleRate;

/** Places each clip at its scene start on one mono track of `total` seconds at `sampleRate`. */
export function mix(
  clips: Pcm[],
  starts: number[],
  total: number,
  sampleRate: number,
): Float32Array {
  const track = new Float32Array(Math.ceil(total * sampleRate));
  clips.forEach((clip, i) => {
    const offset = Math.round(starts[i]! * sampleRate);
    const ratio = clip.sampleRate / sampleRate;
    const length = Math.floor(clip.samples.length / ratio);
    for (let j = 0; j < length && offset + j < track.length; j++) {
      // Linear resampling is plenty for speech.
      const at = j * ratio;
      const k = Math.floor(at);
      const a = clip.samples[k]!;
      const b = clip.samples[Math.min(k + 1, clip.samples.length - 1)]!;
      track[offset + j]! += a + (b - a) * (at - k);
    }
  });
  return track;
}
