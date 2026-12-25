import type { AiEvent, AiProvider } from "../index.ts";
import { base64, classify, fail, jsonLines, obj, str } from "../jsonl.ts";

/**
 * Claude Code. Attachments travel inline on stdin as stream-json content blocks, so images and
 * PDFs need no files and no tools. `--restricted`, `--strict-mcp-config` and `--tools ""` keep the
 * student's own settings, hooks, MCP servers and tools out of the run.
 */
export const claude: AiProvider = {
  id: "claude",
  name: "Claude",
  program: "claude",
  // Everything Claude Code ranks above the /login sign-in in CLAUDE_CONFIG_DIR, per
  // https://code.claude.com/docs/en/authentication#authentication-precedence (checked
  // 2026-12-24): cloud provider switches, ANTHROPIC_AUTH_TOKEN, ANTHROPIC_API_KEY,
  // CLAUDE_CODE_OAUTH_TOKEN (a `claude setup-token` token, which "takes precedence over
  // keychain-stored credentials", so a parent's or a CI token would answer instead of the
  // student's own sign-in), then named Anthropic profiles and federation credentials, which bill
  // an organization. CLAUDE_CODE_OAUTH_REFRESH_TOKEN would make `auth login` skip the browser.
  envRemove: [
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "ANTHROPIC_BASE_URL",
    "ANTHROPIC_CUSTOM_HEADERS",
    "CLAUDE_CODE_OAUTH_TOKEN",
    "CLAUDE_CODE_OAUTH_REFRESH_TOKEN",
    "CLAUDE_CODE_OAUTH_SCOPES",
    "ANTHROPIC_PROFILE",
    "ANTHROPIC_FEDERATION_RULE_ID",
    "ANTHROPIC_ORGANIZATION_ID",
    "CLAUDE_CODE_USE_BEDROCK",
    "CLAUDE_CODE_USE_VERTEX",
    "CLAUDE_CODE_USE_FOUNDRY",
    "CLAUDE_CODE_USE_MANTLE",
    "CLAUDE_CODE_USE_ANTHROPIC_AWS",
    "CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD",
    "CLAUDECODE",
    "CLAUDE_CODE_ENTRYPOINT",
  ],
  capabilities: { image: "inline", pdf: "inline" },
  version: { args: ["--version"], parse: (out) => /(\d+\.\d+\.\d+)/.exec(out)?.[1] ?? null },
  signIn: { args: ["auth", "login"] },
  // Prints JSON with `loggedIn` (and exits 1 when signed out). The same envRemove applies, or a
  // stray token would report someone else's sign-in.
  status: {
    kind: "command",
    args: ["auth", "status"],
    parse({ stdout, stderr }) {
      let value: unknown;
      try {
        value = JSON.parse(stdout);
      } catch {
        value = undefined;
      }
      const report = obj(value);
      if (typeof report?.loggedIn !== "boolean")
        return { type: "error", error: classify([stdout, stderr].join("\n")) };
      const detail = `loggedIn=${report.loggedIn} authMethod=${str(report.authMethod) ?? "unknown"}`;
      return { type: report.loggedIn ? "signed_in" : "signed_out", detail };
    },
  },
  // ANTHROPIC_CONFIG_DIR holds Anthropic profiles; an active federation profile there would
  // outrank the sign-in, so it moves into the app-owned folder too.
  profile: (dir) => ({ CLAUDE_CONFIG_DIR: dir, ANTHROPIC_CONFIG_DIR: `${dir}/anthropic` }),

  ask(request) {
    const content = [
      ...request.attachments.map((a) => {
        if (a.kind === "image")
          return {
            type: "image",
            source: { type: "base64", media_type: a.mediaType, data: base64(a.bytes) },
          };
        if (a.kind === "pdf")
          return {
            type: "document",
            source: { type: "base64", media_type: "application/pdf", data: base64(a.bytes) },
          };
        return { type: "text", text: `<source name="${a.name}">\n${a.text}\n</source>` };
      }),
      { type: "text", text: request.prompt },
    ];
    return {
      args: [
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--restricted",
        "--strict-mcp-config",
        "--tools",
        "",
        "--disable-slash-commands",
        "--no-session-persistence",
        "--system-prompt",
        request.system,
      ],
      stdin: `${JSON.stringify({ type: "user", message: { role: "user", content } })}\n`,
      env: {},
      files: [],
    };
  },

  parser() {
    const plain: string[] = [];
    let finished = false;
    return jsonLines({
      text: (line) => plain.push(line),
      line(event): AiEvent[] {
        if (event.type === "assistant") {
          const message = obj(event.message);
          const blocks = Array.isArray(message?.content) ? message.content : [];
          return blocks.flatMap((block) => {
            const text = str(obj(block)?.text);
            return obj(block)?.type === "text" && text ? [{ type: "text", text } as const] : [];
          });
        }
        if (event.type !== "result") return [];
        finished = true;
        const result = str(event.result) ?? "";
        const status =
          typeof event.api_error_status === "number" ? event.api_error_status : undefined;
        if (event.is_error === true || event.subtype !== "success") {
          const errors = Array.isArray(event.errors)
            ? event.errors.filter((e) => typeof e === "string")
            : [];
          return [fail([result, ...errors].filter(Boolean).join("\n"), status)];
        }
        return [{ type: "done", answer: result }];
      },
      end: ({ stderr }) => (finished ? [] : [fail([...plain, stderr].join("\n"))]),
    });
  },
};
