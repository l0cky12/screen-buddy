/**
 * Draws every frame at a fixed time and encodes an MP4 in the webview with WebCodecs and the
 * mediabunny muxer, so the app ships no ffmpeg (the spike's tested stack carried 27 MiB of it).
 * H.264 and AAC where the webview has them (WebView2 does); VP9 and Opus otherwise.
 */
import {
  AudioSample,
  AudioSampleSource,
  BufferTarget,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  QUALITY_MEDIUM,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
} from "mediabunny";
import { drawFrame } from "./draw.ts";
import { CANVAS, FPS, type SceneScript, type Timeline } from "./video.ts";
import { mix, type Pcm } from "./wav.ts";

const SAMPLE_RATE = 48_000;

export class VideoEncodeError extends Error {}

export async function encodeVideo(
  script: SceneScript,
  timeline: Timeline,
  clips: Pcm[],
  onProgress?: (fraction: number) => void,
): Promise<Uint8Array> {
  const { width, height } = CANVAS;
  const [videoCodec, audioCodec] = await Promise.all([
    getFirstEncodableVideoCodec(["avc", "vp9", "av1"], { width, height }),
    getFirstEncodableAudioCodec(["aac", "opus"], { numberOfChannels: 1, sampleRate: SAMPLE_RATE }),
  ]);
  if (!videoCodec || !audioCodec) throw new VideoEncodeError("This computer can't encode video.");

  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new VideoEncodeError("No 2D canvas.");
  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: "in-memory" }),
    target: new BufferTarget(),
  });
  const video = new CanvasSource(canvas, {
    codec: videoCodec,
    quality: QUALITY_MEDIUM,
    keyFrameInterval: 2,
  });
  const audio = new AudioSampleSource({ codec: audioCodec, quality: QUALITY_MEDIUM });
  output.addVideoTrack(video, { frameRate: FPS });
  output.addAudioTrack(audio);
  await output.start();

  const frames = Math.round(timeline.total * FPS);
  for (let i = 0; i < frames; i++) {
    drawFrame(ctx, script, timeline, i / FPS);
    await video.add(i / FPS, 1 / FPS);
    if (i % FPS === 0) onProgress?.(i / frames);
  }

  const track = mix(clips, timeline.starts, frames / FPS, SAMPLE_RATE);
  for (let at = 0; at < track.length; at += SAMPLE_RATE) {
    const sample = new AudioSample({
      data: track.subarray(at, at + SAMPLE_RATE),
      format: "f32",
      numberOfChannels: 1,
      sampleRate: SAMPLE_RATE,
      timestamp: at / SAMPLE_RATE,
    });
    await audio.add(sample);
    sample.close();
  }
  await output.finalize();
  onProgress?.(1);
  return new Uint8Array(output.target.buffer!);
}
