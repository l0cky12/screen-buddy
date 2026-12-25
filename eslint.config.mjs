import js from "@eslint/js";
import next from "@next/eslint-plugin-next";
import { defineConfig, globalIgnores } from "eslint/config";
import hooks from "eslint-plugin-react-hooks";
import ts from "typescript-eslint";

export default defineConfig([
  globalIgnores([
    "**/.next/**",
    "**/dist/**",
    "**/src-tauri/**",
    "**/next-env.d.ts",
    "apps/web/public/sw.js",
    ".audit/**",
    "spikes/**",
    "coverage/**",
    "playwright-report/**",
    "test-results/**",
  ]),
  js.configs.recommended,
  ...ts.configs.recommended,
  { files: ["**/*.{ts,tsx}"], ...hooks.configs.flat.recommended },
  {
    files: ["apps/web/src/**/*.{ts,tsx}"],
    ...next.configs["core-web-vitals"],
    settings: { next: { rootDir: "apps/web/" } },
  },
]);
