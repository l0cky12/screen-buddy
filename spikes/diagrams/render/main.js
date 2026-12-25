import { convertToExcalidrawElements, exportToSvg } from "@excalidraw/excalidraw";
import { parseMermaidToExcalidraw } from "@excalidraw/mermaid-to-excalidraw";

// Statuses, in the order the pipeline can fail:
// extract_failed, parse_failed, convert_failed, render_failed,
// rendered_fallback_image, rendered_empty, ok

const MERMAID_START = /^(flowchart|graph|sequenceDiagram|classDiagram|erDiagram|stateDiagram|gantt|quadrantChart|timeline|pie|mindmap|journey|gitGraph)/;

// Take the first fenced block. An unfenced reply is accepted only when it already looks like the payload,
// which is what a forgiving production extractor would do.
function extract(text, pipeline) {
  const fenced = text.match(/```[ \t]*([\w-]*)[ \t]*\r?\n([\s\S]*?)```/);
  if (fenced) return fenced[2].trim();
  const bare = text.trim();
  if (pipeline === "skeleton" && bare.startsWith("[")) return bare;
  if (pipeline === "mermaid" && MERMAID_START.test(bare)) return bare;
  return null;
}

const SHAPES = new Set(["rectangle", "ellipse", "diamond"]);

function area(b) { return Math.max(0, b.x2 - b.x1) * Math.max(0, b.y2 - b.y1); }
function box(e) { return { x1: e.x, y1: e.y, x2: e.x + e.width, y2: e.y + e.height }; }
function inter(a, b) {
  return { x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1), x2: Math.min(a.x2, b.x2), y2: Math.min(a.y2, b.y2) };
}
function contains(a, b) { return a.x1 <= b.x1 && a.y1 <= b.y1 && a.x2 >= b.x2 && a.y2 >= b.y2; }
function distToBox(p, b) {
  const dx = Math.max(b.x1 - p[0], 0, p[0] - b.x2);
  const dy = Math.max(b.y1 - p[1], 0, p[1] - b.y2);
  return Math.hypot(dx, dy);
}

// Cheap heuristics to help the human visual check; they never decide legibility.
function lint(els) {
  const shapes = els.filter((e) => SHAPES.has(e.type));
  let overlaps = 0;
  for (let i = 0; i < shapes.length; i++) {
    for (let j = i + 1; j < shapes.length; j++) {
      const a = box(shapes[i]);
      const b = box(shapes[j]);
      if (contains(a, b) || contains(b, a)) continue;
      const overlap = area(inter(a, b));
      if (overlap > 0.1 * Math.min(area(a), area(b))) overlaps++;
    }
  }
  const byId = new Map(els.map((e) => [e.id, e]));
  let textOverflow = 0;
  for (const e of els) {
    if (e.type !== "text" || !e.containerId) continue;
    const c = byId.get(e.containerId);
    if (c && (e.height > c.height + 2 || e.width > c.width + 2)) textOverflow++;
  }
  const targets = els.filter((e) => e.type !== "arrow" && e.type !== "line" && e.width > 0).map(box);
  let danglingArrows = 0;
  for (const e of els.filter((e) => e.type === "arrow")) {
    const pts = e.points;
    const ends = [pts[0], pts[pts.length - 1]].map((p) => [e.x + p[0], e.y + p[1]]);
    const bound = [e.startBinding, e.endBinding];
    const missesItsTarget = ends.some((p, i) => {
      const t = bound[i] ? byId.get(bound[i].elementId) : null;
      return t ? distToBox(p, box(t)) > 20 : !targets.some((b) => distToBox(p, b) <= 20);
    });
    if (missesItsTarget) danglingArrows++;
  }
  return { overlaps, textOverflow, danglingArrows };
}

async function renderDiagram(pipeline, text) {
  const out = document.getElementById("out");
  out.innerHTML = "";
  const base = { status: null, detail: "", elementCount: 0, imageCount: 0, lint: null };
  const fail = (status, e) => ({ ...base, status, detail: String(e?.message ?? e).slice(0, 300) });

  const code = extract(text, pipeline);
  if (!code) return fail("extract_failed", "no fenced code block found");

  let elements;
  let files = {};
  if (pipeline === "mermaid") {
    let parsed;
    try {
      parsed = await parseMermaidToExcalidraw(code);
    } catch (e) {
      return fail("parse_failed", e);
    }
    try {
      elements = convertToExcalidrawElements(parsed.elements);
      files = parsed.files ?? {};
    } catch (e) {
      return fail("convert_failed", e);
    }
  } else {
    let skeleton;
    try {
      skeleton = JSON.parse(code);
      if (!Array.isArray(skeleton)) throw new Error("top level JSON value is not an array");
    } catch (e) {
      return fail("parse_failed", e);
    }
    try {
      elements = convertToExcalidrawElements(skeleton);
    } catch (e) {
      return fail("convert_failed", e);
    }
  }

  const live = elements.filter((e) => !e.isDeleted);
  // Non-finite geometry means the converter, not the exporter, produced garbage.
  const bad = live.find((e) => ["x", "y", "width", "height"].some((k) => !Number.isFinite(e[k])) || (e.points ?? []).some((p) => !p.every(Number.isFinite)));
  if (bad) return { ...base, elementCount: live.length, status: "convert_failed", detail: `non-finite geometry in converted ${bad.type} element` };
  const imageCount = live.filter((e) => e.type === "image").length;
  const types = {};
  for (const e of live) types[e.type] = (types[e.type] ?? 0) + 1;
  const arrows = live.filter((e) => e.type === "arrow");
  const boundArrows = arrows.filter((e) => e.startBinding && e.endBinding).length;
  const info = { ...base, elementCount: live.length, imageCount, types, arrows: arrows.length, boundArrows };

  let svg;
  try {
    svg = await exportToSvg({
      elements: live,
      appState: { exportBackground: true, viewBackgroundColor: "#ffffff", exportWithDarkMode: false },
      files,
      exportPadding: 16,
    });
    const nan = svg.outerHTML.match(/.{0,40}\bNaN\b.{0,20}/);
    if (nan) throw new Error(`svg contains NaN: ${nan[0]}`);
    out.appendChild(svg);
    await document.fonts.ready;
  } catch (e) {
    return { ...info, status: "render_failed", detail: String(e?.message ?? e).slice(0, 300) };
  }

  info.lint = lint(live);
  if (imageCount > 0) return { ...info, status: "rendered_fallback_image", detail: "mermaid fell back to an image element" };
  if (live.length < 3) return { ...info, status: "rendered_empty", detail: `${live.length} elements` };
  return { ...info, status: "ok" };
}

window.renderDiagram = renderDiagram;
window.rendererReady = true;
