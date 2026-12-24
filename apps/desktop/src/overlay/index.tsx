import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { annotationsSchema, type Annotation } from "@screen-buddy/annotations";
import { Overlay } from "@screen-buddy/ui";
import "@screen-buddy/ui/styles.css";
import "../transparent.css";
import { onAnnotations } from "../native";

function DesktopOverlay() {
  const [marks, setMarks] = useState<Annotation[]>([]);
  useEffect(
    () =>
      onAnnotations((payload) => {
        const parsed = annotationsSchema.safeParse(payload);
        setMarks(parsed.success ? parsed.data : []);
      }),
    [],
  );
  return marks.length ? <Overlay annotations={marks} passive /> : null;
}

createRoot(document.getElementById("root")!).render(<DesktopOverlay />);
