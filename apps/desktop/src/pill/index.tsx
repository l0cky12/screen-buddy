import { createRoot } from "react-dom/client";
import "@screen-buddy/ui/styles.css";
import "../transparent.css";
import "./pill.css";
import { Panel } from "./Panel";

createRoot(document.getElementById("root")!).render(<Panel />);
