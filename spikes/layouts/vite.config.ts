import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
const workspace = join(here, "../../packages/workspace/src");

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@workspace": workspace,
      // packages/workspace/src/testing.ts imports vitest at the top of the file, so the
      // in-memory port cannot be used in a browser without this shim. See REPORT.md.
      vitest: join(here, "src/vitest-shim.ts"),
    },
  },
  server: { fs: { allow: [join(here, "../..")] } },
  build: { outDir: join(here, "dist"), emptyOutDir: true },
});
