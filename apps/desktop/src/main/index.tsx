import { createRoot } from "react-dom/client";
import "@screen-buddy/ui/styles.css";
import "@screen-buddy/ui/study.css";
import "./main.css";
import { MainWindow } from "./MainWindow";

createRoot(document.getElementById("root")!).render(<MainWindow />);
