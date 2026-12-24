export interface Texture {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export const initialView = { yaw: 0.29, pitch: 0.28 };

const strata = [
  [0, 255, 242, 117],
  [0.188, 255, 245, 117],
  [0.205, 255, 149, 21],
  [0.22, 255, 202, 32],
  [0.37, 255, 158, 20],
  [0.52, 255, 106, 6],
  [0.54, 255, 172, 30],
  [0.547, 255, 231, 94],
  [0.55, 174, 38, 14],
  [0.57, 243, 67, 22],
  [0.72, 238, 54, 22],
  [0.86, 207, 41, 28],
  [0.93, 245, 86, 16],
  [0.955, 255, 144, 31],
  [0.962, 255, 185, 65],
  [0.965, 94, 44, 36],
  [0.99, 93, 53, 51],
  [1, 205, 154, 113],
] as const;

function strataPalette() {
  const palette = new Uint8ClampedArray(1025 * 3);
  for (let i = 1; i < strata.length; i++) {
    const start = strata[i - 1]!;
    const end = strata[i]!;
    for (let j = Math.round(start[0] * 1024); j <= Math.round(end[0] * 1024); j++) {
      const fraction = (j / 1024 - start[0]) / (end[0] - start[0]);
      for (let k = 1; k <= 3; k++) {
        palette[j * 3 + k - 1] = start[k]! + (end[k]! - start[k]!) * fraction;
      }
    }
  }
  return palette;
}

const palette = strataPalette();

// Cast parallel rays through a sphere with its positive X/Z quadrant removed.
// The exposed inner core stays spherical so it is visible through the cut.
export function renderEarth(output: Texture, map: Texture, { yaw, pitch } = initialView) {
  const cy = Math.cos(yaw),
    sy = Math.sin(yaw);
  const cp = Math.cos(pitch),
    sp = Math.sin(pitch);
  const cr = Math.cos(0.32),
    sr = Math.sin(0.32);
  const du = cp * sy,
    dw = cp * cy;
  const size = Math.min(output.width, output.height);
  const pixels = output.data;
  pixels.fill(0);
  for (let row = 0; row < output.height; row++) {
    const y = (2 * row + 1 - output.height) / size;
    for (let col = 0; col < output.width; col++) {
      const x = (2 * col + 1 - output.width) / size;
      const r2 = x * x + y * y;
      if (r2 > 1) continue;
      const z = Math.sqrt(1 - r2);
      const i = (row * output.width + col) * 4;
      const h = x * cr - y * sr,
        v = x * sr + y * cr;
      const u0 = h * cy + v * sp * sy,
        w0 = v * sp * cy - h * sy;
      const u = u0 + du * z,
        w = w0 + dw * z;
      if (u <= 0 || w <= 0) {
        const longitude = Math.atan2(u, w) / (2 * Math.PI) + 0.355;
        const latitude = Math.asin(Math.max(-1, Math.min(1, v * cp - sp * z))) / Math.PI;
        const tx = Math.floor((longitude - Math.floor(longitude)) * map.width);
        const ty = Math.min(map.height - 1, Math.floor((latitude + 0.5) * map.height));
        const ti = (ty * map.width + tx) * 4;
        const light = Math.max(0, z * 0.78 - y * 0.54 - x * 0.32);
        const shade = 0.51 + light * 0.68;
        const rim = (1 - z) ** 3;
        pixels[i] = map.data[ti]! * shade + rim * 45;
        pixels[i + 1] = map.data[ti + 1]! * shade + rim * 99;
        pixels[i + 2] = map.data[ti + 2]! * shade + rim * 143 + 12;
      } else {
        const side = du > 0 ? -u0 / du : -Infinity;
        const face = dw > 0 ? -w0 / dw : -Infinity;
        const cut = Math.max(side, face);
        const coreZ = r2 < 0.19 ** 2 ? Math.sqrt(0.19 ** 2 - r2) : -Infinity;
        if (coreZ > cut) {
          const hot = (coreZ * 0.83 - x * 0.3 - y * 0.5) / 0.19;
          pixels[i] = 255;
          pixels[i + 1] = 214 + hot * 47;
          pixels[i + 2] = 62 + hot * 150;
        } else {
          if (cut < -z) continue;
          const r = Math.sqrt(r2 + cut * cut);
          const band = Math.min(1024, Math.round(r * 1024)) * 3;
          const t = Math.sin(r * 82 + Math.sin(v * 14) * 1.6 + Math.sin(h * 25));
          const grain = Math.sin(r * 239 + t * 4 + v * 28) * 3 + t * 4;
          const shade = (cut === side ? 0.74 : 1.02) + grain * 0.003 - y * 0.08;
          pixels[i] = palette[band]! * shade;
          pixels[i + 1] = palette[band + 1]! * shade + grain;
          pixels[i + 2] = palette[band + 2]! * shade;
        }
      }
      pixels[i + 3] = Math.min(1, (1 - r2) * size * 0.35) * 255;
    }
  }
}
