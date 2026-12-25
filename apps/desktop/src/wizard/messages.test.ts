import { describe as suite, expect, it } from "vitest";
import { describe, copy } from "./messages.ts";

suite("describe", () => {
  it("sends a signed-out student back to sign in", () => {
    const problem = describe({ kind: "not_signed_in", detail: "401 Unauthorized" }, "claude");
    expect(problem.next).toBe("signin");
    expect(problem.body).toContain("Claude");
  });

  it("never shows the CLI's own wording", () => {
    const detail = "ERROR stream disconnected before completion: usage_limit_reached";
    for (const kind of ["rate_limited", "failed", "not_installed", "unsupported_input"] as const) {
      const problem = describe({ kind, detail }, "codex");
      expect(`${problem.title} ${problem.body}`).not.toContain("usage_limit_reached");
    }
  });

  it("passes the CLI's reset time through for a usage limit", () => {
    const problem = describe({ kind: "rate_limited", detail: "", retryAt: "Try again at 4:15 PM" }, "grok");
    expect(problem.body).toContain("Try again at 4:15 PM");
  });

  it("uses plain names for every provider", () => {
    expect(Object.values(copy).map((c) => c.label)).toEqual(["Claude", "ChatGPT", "Grok"]);
  });
});
