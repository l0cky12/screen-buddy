import type { AiErrorKind, ProviderId, SignInStatus } from "./index.ts";

export const scenarios = ["text", "image", "pdf", "not-signed-in", "rate-limited"] as const;
export type Scenario = (typeof scenarios)[number];

/** Recordings of `status()`: the status command, or the probe question for Grok. */
export const statusScenarios = ["status-signed-in", "status-signed-out"] as const;
export type StatusScenario = (typeof statusScenarios)[number];

/** What the student must see for each recorded scenario, whichever CLI produced it. */
export const expected: Record<Scenario, { type: "done" } | { type: "error"; kind: AiErrorKind }> = {
  text: { type: "done" },
  image: { type: "done" },
  pdf: { type: "done" },
  "not-signed-in": { type: "error", kind: "not_signed_in" },
  "rate-limited": { type: "error", kind: "rate_limited" },
};

export const expectedStatus: Record<StatusScenario, SignInStatus["type"]> = {
  "status-signed-in": "signed_in",
  "status-signed-out": "signed_out",
};

/**
 * Status recordings this machine cannot make. Claude has no subscription sign-in here (its answer
 * fixtures went through a gateway token, which the status check strips on purpose), so a
 * signed-in `claude auth status` needs the owner's own Claude login.
 */
export const needsOwner: { provider: ProviderId; scenario: StatusScenario }[] = [
  { provider: "claude", scenario: "status-signed-in" },
];

/** A recorded transcript: packages/ai/fixtures/<provider>/<scenario>.json. */
export type Fixture = {
  provider: ProviderId;
  scenario: Scenario | StatusScenario;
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
