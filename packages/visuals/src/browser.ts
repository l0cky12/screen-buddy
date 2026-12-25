/** The parts that need a DOM: Excalidraw conversion, canvas drawing and WebCodecs encoding. */
export { toScene, sceneSvg } from "./scene.ts";
export { drawFrame } from "./draw.ts";
export { encodeVideo, VideoEncodeError } from "./encode.ts";
