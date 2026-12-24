import { MAX_IMAGE_CHARS } from "@screen-buddy/annotations";

export interface Still {
  url: string;
  width: number;
  height: number;
}

export function takeStill(image: CanvasImageSource, width: number, height: number): Still {
  if (!width || !height) throw new Error("No frame is ready yet. Try again in a moment.");
  const scale = Math.min(1, 1920 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser couldn’t draw the screenshot.");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.94, 0.8, 0.65, 0.5]) {
    const url = canvas.toDataURL("image/jpeg", quality);
    if (url.length <= MAX_IMAGE_CHARS && url.startsWith("data:image/jpeg;base64,")) {
      return { url, width: canvas.width, height: canvas.height };
    }
  }
  throw new Error("Try capturing a smaller part of your screen.");
}

export async function loadStill(url: string): Promise<Still> {
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch {
    throw new Error("That image couldn’t be opened. Choose another screenshot.");
  }
  return takeStill(image, image.naturalWidth, image.naturalHeight);
}

export async function uploadStill(file: File): Promise<Still> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
    throw new Error("Choose a PNG, JPEG or WebP screenshot.");
  if (file.size > 15 * 1024 * 1024) throw new Error("Choose an image under 15 MB.");
  const url = URL.createObjectURL(file);
  try {
    return await loadStill(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}
