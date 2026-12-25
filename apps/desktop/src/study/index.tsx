import { createRoot } from "react-dom/client";
import "@screen-buddy/ui/styles.css";
import "../transparent.css";
import { StudyWindow } from "./StudyWindow";

createRoot(document.getElementById("root")!).render(<StudyWindow />);
