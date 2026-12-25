import { createRoot } from "react-dom/client";
import "@screen-buddy/ui/styles.css";
import "../transparent.css";
import { Wizard } from "./Wizard";

createRoot(document.getElementById("root")!).render(<Wizard />);
