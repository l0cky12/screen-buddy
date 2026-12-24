import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { annotationsSchema, type Annotation } from "@screen-buddy/annotations";
import { Overlay } from "@screen-buddy/ui";
import "@screen-buddy/ui/styles.css";
import "./styles.css";
import { Panel } from "./Panel";
import { subscribe } from "./native";

function DesktopOverlay() {
  const [marks, setMarks] = useState<Annotation[]>([]);
  useEffect(
    () =>
      subscribe<unknown>(
        "annotations",
        ({ payload }) => {
          const parsed = annotationsSchema.safeParse(payload);
          setMarks(parsed.success ? parsed.data : []);
        },
        () => setMarks([]),
      ),
    [],
  );
  return marks.length ? <Overlay annotations={marks} passive /> : null;
}

createRoot(document.getElementById("root")!).render(
  getCurrentWindow().label === "overlay" ? <DesktopOverlay /> : <Panel />,
);
