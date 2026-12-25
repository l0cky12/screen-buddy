/** The fake AI. It streams a canned answer and returns a canned Excalidraw-like scene. No model is called. */

const ANSWER =
  "The mitochondria is the part of a cell that makes energy. It takes in sugar (glucose) and oxygen, " +
  "and turns them into a molecule called ATP. Cells use ATP like a rechargeable battery to power " +
  "everything they do. That is why people call the mitochondria the powerhouse of the cell.";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Yields the answer a few words at a time, like a real stream. */
export async function* streamAnswer(_question: string): AsyncGenerator<string> {
  const words = ANSWER.split(" ");
  for (let i = 0; i < words.length; i += 3) {
    await sleep(25);
    yield words.slice(i, i + 3).join(" ") + (i + 3 < words.length ? " " : "");
  }
}

type SceneElement = Record<string, unknown> & { id: string; type: "rectangle" | "text" | "arrow" };

const box = (id: string, x: number, y: number, label: string, fill: string): SceneElement[] => [
  { id, type: "rectangle", x, y, width: 150, height: 70, strokeColor: "#1e1e1e", backgroundColor: fill, roughness: 1 },
  { id: `${id}-label`, type: "text", x: x + 75, y: y + 40, text: label, containerId: id, textAlign: "center" },
];
const arrow = (id: string, x: number, y: number, dx: number, dy: number): SceneElement => ({
  id,
  type: "arrow",
  x,
  y,
  points: [
    [0, 0],
    [dx, dy],
  ],
  strokeColor: "#1e1e1e",
});

export const diagramText = "Glucose and oxygen go in. The mitochondria makes ATP, which is energy the cell can use.";

/** What the model would send back, already in Excalidraw's element shape. */
export function makeDiagramScene(): SceneElement[] {
  return [
    ...box("glucose", 20, 40, "Glucose", "#ffec99"),
    ...box("oxygen", 20, 160, "Oxygen", "#a5d8ff"),
    ...box("mito", 250, 100, "Mitochondria", "#b2f2bb"),
    ...box("atp", 480, 100, "ATP (energy)", "#ffc9c9"),
    arrow("a1", 170, 75, 80, 50),
    arrow("a2", 170, 195, 80, -55),
    arrow("a3", 400, 135, 80, 0),
  ];
}
