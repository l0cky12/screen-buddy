import type { AiErrorKind, ProviderId } from "./index.ts";

export const scenarios = ["text", "image", "pdf", "not-signed-in", "rate-limited"] as const;
export type Scenario = (typeof scenarios)[number];

/** What the student must see for each recorded scenario, whichever CLI produced it. */
export const expected: Record<Scenario, { type: "done" } | { type: "error"; kind: AiErrorKind }> = {
  text: { type: "done" },
  image: { type: "done" },
  pdf: { type: "done" },
  "not-signed-in": { type: "error", kind: "not_signed_in" },
  "rate-limited": { type: "error", kind: "rate_limited" },
};

/** A recorded transcript: packages/ai/fixtures/<provider>/<scenario>.json. */
export type Fixture = {
  provider: ProviderId;
  scenario: Scenario;
  cliVersion: string;
  recordedAt: string;
  recordedWith: string;
  provenance: string;
  invocation: {
    program: string;
    args: string[];
    stdinChars: number | null;
    envRemove: string[];
    env: Record<string, string>;
    files: { name: string; bytes: number }[];
  };
  stubRequests: string[];
  exitCode: number | null;
  spawnFailed: string | null;
  durationMs: number;
  stdout: string;
  stderr: string;
};
