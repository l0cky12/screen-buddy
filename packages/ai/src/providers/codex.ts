import type { AiEvent, AiProvider, Attachment } from "../index.ts";
import { classify, fail, jsonLines, obj, str } from "../jsonl.ts";

const extension = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" } as const;

/** Folds instructions and text sources into one prompt. Codex has no system prompt flag. */
export function composePrompt(system: string, attachments: Attachment[], prompt: string) {
  const sources = attachments
    .filter((a) => a.kind === "text")
    .map((a) => `<source name="${a.name}">\n${a.text}\n</source>`);
  return [`<instructions>\n${system}\n</instructions>`, ...sources, prompt].join("\n\n");
}

/**
 * OpenAI Codex CLI. The prompt goes on stdin ("-") to stay clear of the Windows command-line
 * limit; images are written to the working folder and passed with --image=<name> (the
 * space-separated form swallows the next argument). Codex waits for stdin to close.
 * PDFs need converting first: without the user's plugins Codex has no PDF reader, so `ask()`
 * sends their text and page pictures instead (`AskOptions.readPdf`).
 */
export const codex: AiProvider = {
  id: "codex",
  name: "ChatGPT (Codex)",
  program: "codex",
  envRemove: ["OPENAI_API_KEY", "CODEX_API_KEY", "OPENAI_BASE_URL"],
  capabilities: { image: "file", pdf: "none" },
  version: { args: ["--version"], parse: (out) => /(\d+\.\d+\.\d+)/.exec(out)?.[1] ?? null },
  signIn: { args: ["login"] },
  // "Logged in using ChatGPT" and exit 0, or "Not logged in" and exit 1.
  status: {
    kind: "command",
    args: ["login", "status"],
    parse({ code, stdout, stderr }) {
      const text = `${stdout}\n${stderr}`.trim();
      if (/not logged in/i.test(text)) return { type: "signed_out", detail: text };
      if (code === 0 && /logged in/i.test(text)) return { type: "signed_in", detail: text };
      return { type: "error", error: classify(text) };
    },
  },
  // CODEX_HOME holds auth.json, config.toml and the global AGENTS.md.
  profile: (dir) => ({ CODEX_HOME: dir }),

  ask(request) {
    const images = request.attachments.flatMap((a, i) =>
      a.kind === "image"
        ? [{ name: `attachment-${i + 1}.${extension[a.mediaType]}`, bytes: a.bytes }]
        : [],
    );
    return {
      args: [
        "exec",
        "--json",
        "--skip-git-repo-check",
        "--ephemeral",
        "--ignore-user-config",
        "--ignore-rules",
        "--sandbox",
        "read-only",
        ...images.map((file) => `--image=${file.name}`),
        "-",
      ],
      stdin: composePrompt(request.system, request.attachments, request.prompt),
      env: {},
      files: images,
    };
  },

  parser() {
    const plain: string[] = [];
    let answer: string | undefined;
    let failure: string | undefined;
    return jsonLines({
      text: (line) => plain.push(line),
      line(event): AiEvent[] {
        const item = obj(event.item);
        if (event.type === "item.completed" && item?.type === "agent_message") {
          const text = str(item.text);
          if (!text) return [];
          answer = text;
          return [{ type: "text", text }];
        }
        // Config warnings arrive as error items with severity "warning"; they are not failures.
        if (
          event.type === "item.completed" &&
          item?.type === "error" &&
          item.severity !== "warning"
        )
          failure = str(item.message) ?? failure;
        if (event.type === "error") failure = str(event.message) ?? failure;
        if (event.type === "turn.failed") failure = str(obj(event.error)?.message) ?? failure;
        if (event.type === "turn.completed" && answer !== undefined && failure === undefined)
          return [{ type: "done", answer }];
        return [];
      },
      end({ code, stderr }) {
        if (failure !== undefined || code !== 0 || answer === undefined)
          return [fail([failure, ...plain, stderr].filter(Boolean).join("\n"))];
        return [];
      },
    });
  },
};
