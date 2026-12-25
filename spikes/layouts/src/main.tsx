import { createRoot } from "react-dom/client";
import { WorkspaceProvider } from "./workspace.tsx";
import { Sidebar } from "./layouts/Sidebar.tsx";
import { Canvas } from "./layouts/Canvas.tsx";
import { Notebook } from "./layouts/Notebook.tsx";
import "./styles.css";

const layouts = { sidebar: Sidebar, canvas: Canvas, notebook: Notebook };

function Picker() {
  return (
    <main className="picker">
      <h1>Pick a layout to try</h1>
      <ul>
        {Object.keys(layouts).map((name) => (
          <li key={name}>
            <a href={`?layout=${name}`}>{name}</a>
          </li>
        ))}
      </ul>
    </main>
  );
}

const name = new URLSearchParams(location.search).get("layout") as keyof typeof layouts | null;
const Layout = name && name in layouts ? layouts[name] : null;

createRoot(document.getElementById("root")!).render(
  Layout ? (
    <WorkspaceProvider>
      <Layout />
    </WorkspaceProvider>
  ) : (
    <Picker />
  ),
);
