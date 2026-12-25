import { createRoot } from "react-dom/client";
import "@screen-buddy/ui/styles.css";
import "../transparent.css";
import { Workspace } from "./Workspace";
import { desktopDeps } from "./native";

createRoot(document.getElementById("root")!).render(<Workspace deps={desktopDeps()} />);
