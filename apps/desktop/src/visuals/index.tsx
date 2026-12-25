import { createRoot } from "react-dom/client";
import "@screen-buddy/ui/styles.css";
import "../transparent.css";
import { VisualsWindow } from "./VisualsWindow";

createRoot(document.getElementById("root")!).render(<VisualsWindow />);
