import { describe as group, expect, it } from "vitest";
import { copy, describe, installFailure, installProblem, signInSteps, terms } from "./messages";

group("wizard messages", () => {
  it("sends an unfinished sign-in back to the sign-in screen", () => {
    const problem = describe({ kind: "not_signed_in", detail: "Not logged in" }, "claude");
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

  it("uses plain names and a different badge for every provider", () => {
    expect(Object.values(copy).map((c) => c.label)).toEqual(["Claude", "ChatGPT", "Grok"]);
    const badges = Object.values(copy).map((c) => c.badge);
    expect(new Set(badges).size).toBe(badges.length);
  });
});

group("terms disclosure", () => {
  it("states each vendor's age rule and never asks for a birthday", () => {
    expect(terms.claude.age).toContain("18 or older");
    expect(terms.claude.age).toContain("no parent-permission option");
    expect(terms.codex.age).toContain("13 or older");
    expect(terms.codex.age).toContain("parent's or guardian's permission");
    expect(terms.grok.age).toContain("13 or older");
    expect(terms.grok.age).toContain("18 or older");
    for (const t of Object.values(terms)) expect(`${t.age} ${t.confirm}`).not.toMatch(/birth|date of|how old/i);
  });

  it("names the vendor in the sentence the student confirms", () => {
    for (const [id, t] of Object.entries(terms)) expect(t.confirm).toContain(copy[id as keyof typeof copy].maker);
  });
});

group("install failures", () => {
  it.each([
    ["File C:\\x\\install.ps1 cannot be loaded because running scripts is disabled on this system.", "blocked"],
    ["iex : Cannot invoke method. Method invocation is supported only on core types in this language mode.", "blocked"],
    ["This program is blocked by group policy. For more information, contact your system administrator.", "blocked"],
    ["irm : The remote server returned an error: (403) Forbidden.", "blocked"],
    ["irm : The underlying connection was closed: Could not establish trust relationship for the SSL/TLS secure channel.", "blocked"],
    ["Operation did not complete successfully because the file contains a virus or potentially unwanted software.", "blocked"],
    ["irm : The remote name could not be resolved: 'claude.ai'", "offline"],
    ["curl: (6) Could not resolve host: x.ai", "offline"],
    ["irm : Unable to connect to the remote server", "offline"],
    ["Installer exited with code 1", "other"],
    ["", "other"],
  ] as const)("%s → %s", (output, expected) => {
    expect(installFailure(output)).toBe(expected);
  });

  it("offers the manual route when the computer blocked the download", () => {
    const problem = installProblem("blocked", "grok");
    expect(problem.body).toContain("add Grok yourself");
    expect(problem.body).toContain("IT team");
  });
});

group("sign-in steps", () => {
  it("describe the window the student will actually see", () => {
    expect(signInSteps("Claude", "windows").join(" ")).toContain("black window");
    expect(signInSteps("Claude", "macos").join(" ")).toContain("Terminal window");
  });
});
