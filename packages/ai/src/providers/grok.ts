import type { AiEvent, AiProvider } from "../index.ts";
import { fail, jsonLines, obj, str } from "../jsonl.ts";

const extension = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" } as const;

export function fileUri(dir: string, name: string) {
  const path = `${dir.replace(/\\/g, "/").replace(/\/$/, "")}/${name}`;
  return path.startsWith("/") ? `file://${encodeURI(path)}` : `file:///${encodeURI(path)}`;
}

/**
 * xAI Grok Build CLI. `--prompt-json` takes ACP content blocks on the command line, so inline
 * images hit the Windows 32,767-character limit; attachments are written to the working folder
 * and sent as resource_link blocks, which Grok opens with its read_file tool.
 * Grok's `result` field joins every assistant message, so the answer is the last message.
 */
export const grok: AiProvider = {
  id: "grok",
  name: "Grok",
  program: "grok",
  envRemove: [
    "XAI_API_KEY",
    "GROK_CODE_XAI_API_KEY",
    "GROK_CLI_CHAT_PROXY_BASE_URL",
    "GROK_MODELS_BASE_URL",
  ],
  capabilities: { image: "file", pdf: "file" },
  version: { args: ["--version"], parse: (out) => /grok (\d+\.\d+\.\d+)/.exec(out)?.[1] ?? null },
  signIn: { args: ["login"] },
  // Grok has no status command, and an unknown subcommand opens its interactive screen.
  status: { kind: "ask" },
  // GROK_HOME alone still loads skills, plugins and rules that Grok borrows from ~/.claude,
  // ~/.cursor and ~/.agents, so the home folder moves too.
  profile: (dir) => ({ GROK_HOME: dir, HOME: dir, USERPROFILE: dir }),

  ask(request, workDir) {
    const files = request.attachments.map((a, i) => {
      const n = i + 1;
      if (a.kind === "image")
        return {
          name: `attachment-${n}.${extension[a.mediaType]}`,
          bytes: a.bytes,
          mime: a.mediaType,
        };
      if (a.kind === "pdf")
        return { name: `attachment-${n}.pdf`, bytes: a.bytes, mime: "application/pdf" };
      return {
        name: `attachment-${n}.txt`,
        bytes: new TextEncoder().encode(a.text),
        mime: "text/plain",
      };
    });
    const blocks = [
      ...files.map((f) => ({
        type: "resource_link",
        uri: fileUri(workDir, f.name),
        name: f.name,
        mimeType: f.mime,
      })),
      { type: "text", text: request.prompt },
    ];
    return {
      args: [
        "--prompt-json",
        JSON.stringify(blocks),
        "--output-format",
        "stream-json",
        "--system-prompt-file",
        "system.txt",
        "--tools",
        "read_file",
        "--no-memory",
        "--no-subagents",
        "--disable-web-search",
        "--max-turns",
        "6",
      ],
      stdin: null,
      env: {},
      files: [
        { name: "system.txt", bytes: new TextEncoder().encode(request.system) },
        ...files.map(({ name, bytes }) => ({ name, bytes })),
      ],
    };
  },

  parser() {
    const plain: string[] = [];
    let last: string | undefined;
    let finished = false;
    return jsonLines({
      text: (line) => plain.push(line),
      line(event): AiEvent[] {
        if (event.type === "assistant") {
          const blocks = obj(event.message)?.content;
          const text = (Array.isArray(blocks) ? blocks : [])
            .map((b) => (obj(b)?.type === "text" ? (str(obj(b)?.text) ?? "") : ""))
            .join("");
          if (!text) return [];
          last = text;
          return [{ type: "text", text }];
        }
        if (event.type !== "result") return [];
        finished = true;
        if (event.is_error === true || event.subtype !== "success")
          return [fail(str(event.result) ?? str(event.error) ?? JSON.stringify(event))];
        return [{ type: "done", answer: last ?? str(event.result) ?? "" }];
      },
      end: ({ stderr }) => (finished ? [] : [fail([...plain, stderr].join("\n"))]),
    });
  },
};
