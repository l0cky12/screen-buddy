import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const here = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: join(here, "render"),
  base: "./",
  define: { "process.env.IS_PREACT": JSON.stringify("false") },
  build: { outDir: join(here, ".render-dist"), emptyOutDir: true, chunkSizeWarningLimit: 10_000 },
});
