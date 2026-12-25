/**
 * Draft → Excalidraw elements → SVG. Needs a DOM (Excalidraw measures text), so it is only in the
 * "./browser" entry and loads lazily with the visuals UI.
 */
import { FONT_FAMILY, convertToExcalidrawElements, exportToSvg } from "@excalidraw/excalidraw";
import { parseMermaidToExcalidraw } from "@excalidraw/mermaid-to-excalidraw";
import type { DiagramScene } from "./artifacts.ts";
import type { DiagramDraft } from "./diagram.ts";

type Skeleton = NonNullable<Parameters<typeof convertToExcalidrawElements>[0]>;
type Element = ReturnType<typeof convertToExcalidrawElements>[number];

function check(elements: readonly Element[]) {
  const live = elements.filter((e) => !e.isDeleted);
  const broken = live.find(
    (e) =>
      ![e.x, e.y, e.width, e.height].every(Number.isFinite) ||
      ("points" in e && e.points.some((p) => !p.every(Number.isFinite))),
  );
  if (broken) throw new Error(`The converter produced a ${broken.type} with no position.`);
  // Mermaid types the converter doesn't support come back as one flat picture. Treat it as a failure.
  if (live.some((e) => e.type === "image"))
    throw new Error("The diagram came back as a flat picture.");
  if (live.length < 3) throw new Error(`Only ${live.length} elements.`);
  return live;
}

/**
 * Excalidraw's default hand-drawn font is downloaded on demand (from a CDN unless the app serves
 * 14 MiB of font files). Its "Helvetica" family is the system sans-serif, so text renders offline
 * and inside the app's `font-src 'self'` policy.
 */
function systemFont(skeleton: Skeleton): Skeleton {
  const fontFamily = FONT_FAMILY.Helvetica;
  return skeleton.map((e) => {
    const withLabel = "label" in e && e.label ? { ...e, label: { ...e.label, fontFamily } } : e;
    return e.type === "text" ? { ...withLabel, fontFamily } : withLabel;
  }) as Skeleton;
}

export async function toScene(draft: DiagramDraft): Promise<DiagramScene> {
  const skeleton =
    draft.format === "skeleton"
      ? (draft.elements as unknown as Skeleton)
      : ((await parseMermaidToExcalidraw(draft.code)).elements as Skeleton);
  const elements = check(convertToExcalidrawElements(systemFont(skeleton)));
  return { elements: JSON.parse(JSON.stringify(elements)) as DiagramScene["elements"] };
}

/** An SVG of the whole scene, sized by its viewBox so CSS can fit it to the panel. */
export async function sceneSvg(scene: DiagramScene): Promise<SVGSVGElement> {
  const svg = await exportToSvg({
    elements: scene.elements as unknown as Element[],
    appState: { exportBackground: true, viewBackgroundColor: "#ffffff", exportWithDarkMode: false },
    files: (scene.files ?? {}) as Parameters<typeof exportToSvg>[0]["files"],
    exportPadding: 16,
    skipInliningFonts: true,
  });
  if (/\bNaN\b/.test(svg.outerHTML)) throw new Error("The drawing has a shape with no position.");
  svg.removeAttribute("width");
  svg.removeAttribute("height");
  return svg;
}
