import type { Model } from "@screen-buddy/annotations";
import type { initialView } from "./earth";

type Vec3 = [number, number, number];
type Solid = Exclude<Model, "earth" | "atom">;
type Face = Vec3[];
const tau = Math.PI * 2;

function ring(n: number, radius: number, y: number, phase = 0): Vec3[] {
  return Array.from({ length: n }, (_, i) => {
    const a = phase + (tau * i) / n;
    return [radius * Math.cos(a), y, radius * Math.sin(a)];
  });
}

function mesh(model: Solid): Face[] {
  if (model === "sphere") {
    const latitudes = Array.from({ length: 13 }, (_, i) => {
      const a = (i * Math.PI) / 12;
      return ring(24, Math.sin(a), Math.cos(a));
    });
    return latitudes.slice(1).flatMap((row, i) =>
      row.map((v, j) => {
        const prev = latitudes[i]!,
          next = (j + 1) % row.length;
        return [v, row[next]!, prev[next]!, prev[j]!];
      }),
    );
  }
  const square = model === "cube" || model === "pyramid";
  const pointed = model === "pyramid" || model === "cone";
  const base = ring(square ? 4 : 32, square ? 1.02 : 0.78, 0.69, square ? Math.PI / 4 : 0);
  if (pointed)
    return [base, ...base.map<Face>((p, i) => [p, base[(i + 1) % base.length]!, [0, -1.04, 0]])];
  const top = base.map<Vec3>(([x, y, z]) => [x, -y, z]);
  return [
    base,
    top,
    ...base.map((p, i) => {
      const next = (i + 1) % base.length;
      return [p, base[next]!, top[next]!, top[i]!];
    }),
  ];
}

const meshes = {
  cube: mesh("cube"),
  sphere: mesh("sphere"),
  cone: mesh("cone"),
  cylinder: mesh("cylinder"),
  pyramid: mesh("pyramid"),
};

function normal(points: Vec3[]): Vec3 {
  const [ax, ay, az] = points[0]!;
  const [bx, by, bz] = points[1]!;
  const [cx, cy, cz] = points.at(-1)!;
  const x = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
  const y = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
  const z = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const scale = (z > 0 ? 1 : -1) / (Math.hypot(x, y, z) || 1);
  return [x * scale, y * scale, z * scale];
}

function ray(view: typeof initialView) {
  const cy = Math.cos(view.yaw),
    sy = Math.sin(view.yaw);
  const cp = Math.cos(view.pitch),
    sp = Math.sin(view.pitch);
  return ([x, y, z]: Vec3): Vec3 => {
    const depth = z * cy - x * sy;
    return [x * cy + z * sy, y * cp - depth * sp, y * sp + depth * cp];
  };
}

function drawAtom(ctx: CanvasRenderingContext2D, rotate: (v: Vec3) => Vec3) {
  type Particle = { point: Vec3; radius: number; color: string };
  const atoms: Particle[] = [];
  for (let n = 0; n < 3; n++) {
    const angle = (n * Math.PI) / 3;
    const orbit = ring(120, 1.18, 0).map<Vec3>(([x, , z]) =>
      rotate([x * Math.cos(angle), x * Math.sin(angle), z]),
    );
    ctx.beginPath();
    for (const [x, y] of orbit) ctx.lineTo(x, y);
    ctx.closePath();
    ctx.strokeStyle = "#7862d9";
    ctx.lineWidth = 0.012;
    ctx.stroke();
    atoms.push({ point: orbit[12 + 38 * n]!, radius: 0.078, color: "#108574" });
  }
  for (const [i, point] of [
    ...ring(3, 0.16, -0.09),
    ...ring(3, 0.16, 0.09, Math.PI / 3),
  ].entries()) {
    atoms.push({ point: rotate(point), radius: 0.19, color: i % 2 ? "#5941df" : "#e6512b" });
  }
  for (const {
    point: [x, y],
    color,
    radius: r,
  } of atoms.sort((a, b) => a.point[2] - b.point[2])) {
    const light = ctx.createRadialGradient(x - r * 0.28, y - r * 0.37, 0, x, y, r);
    light.addColorStop(0, "#fff");
    light.addColorStop(0.65, color);
    light.addColorStop(1, "#382b71");
    ctx.fillStyle = light;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, tau);
    ctx.fill();
  }
}

export function drawGeometry(
  ctx: CanvasRenderingContext2D,
  model: Exclude<Model, "earth">,
  view: typeof initialView,
) {
  const rotate = ray(view);
  const { width, height } = ctx.canvas;
  ctx.clearRect(0, 0, width, height);
  ctx.save();
  ctx.translate(width / 2, height / 2);
  const scale = Math.min(width, height) * 0.37;
  ctx.scale(scale, scale);
  if (model === "atom") drawAtom(ctx, rotate);
  else {
    const faces = meshes[model].map((face) => {
      const vertices = face.map(rotate);
      return { vertices, z: vertices.reduce((sum, v) => sum + v[2], 0) / vertices.length };
    });
    for (const { vertices } of faces.sort((a, b) => a.z - b.z)) {
      const [nx, ny, nz] = normal(vertices);
      const light = Math.max(0, nz * 0.52 - ny * 0.78 - nx * 0.35);
      ctx.beginPath();
      for (const [x, y] of vertices) ctx.lineTo(x, y);
      ctx.closePath();
      ctx.fillStyle = `hsl(${253 - light * 14} 84% ${47 + light * 38}%)`;
      ctx.fill();
      ctx.lineJoin = "round";
      ctx.strokeStyle = model === "sphere" ? "#43389885" : "#362581";
      ctx.lineWidth = model === "sphere" ? 0.006 : 0.012;
      ctx.stroke();
    }
  }
  ctx.restore();
}
