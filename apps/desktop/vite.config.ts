import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    host: "localhost",
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  // One page per native window. `tauri.conf.json` maps them to window labels.
  build: {
    target: "es2022",
    rolldownOptions: {
      input: [
        "index.html",
        "pill.html",
        "overlay.html",
        "setup.html",
        "workspace.html",
        "visuals.html",
        "study.html",
      ],
    },
  },
});
