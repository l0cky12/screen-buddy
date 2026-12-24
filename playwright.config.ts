import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:38107";
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  workers: 2,
  retries: process.env.CI ? 1 : 0,
  timeout: 45000,
  expect: { timeout: 10000 },
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    reducedMotion: "reduce",
  },
  webServer: [
    {
      command: "npm run start -w @screen-buddy/web -- --hostname 127.0.0.1 --port 38107",
      url: baseURL,
      timeout: 90000,
      env: { NEXT_TELEMETRY_DISABLED: "1", OPENAI_API_KEY: "", ANTHROPIC_API_KEY: "" },
    },
    {
      command:
        "npm exec -w @screen-buddy/desktop -- vite preview --host 127.0.0.1 --port 38108 --strictPort",
      url: "http://127.0.0.1:38108",
      timeout: 90000,
    },
  ],
});
