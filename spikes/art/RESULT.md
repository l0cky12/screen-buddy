# Can any CLI make raster images ("visual art")?

Prompt for both runs: "Generate a raster image: a simple labeled diagram of a plant cell for a high
school biology student. Save it as a PNG in the current folder."

| CLI | Result | Evidence |
|---|---|---|
| Codex 0.180.0 (`codex exec --json`, ChatGPT sign-in) | **Yes.** Built-in image generation, headless. 1536x1024 PNG, correct labels, about 1 minute. The file lands in `$CODEX_HOME/generated_images/<thread>/`. With our profile folder that is inside app data, so the app can pick it up without Codex needing write access to the work folder. In `--sandbox read-only` its attempts to copy the file into the work folder were rejected, which is harmless. | `codex-plant-cell.png` |
| Grok Build 1.0.98 (`grok -p`) | **No image model in headless use.** It wrote a Python drawing script and ran it (222 s). That needs Python on the student's machine, and the result is a programmatic drawing rather than generated art. The binary references `GROK_IMAGE_GEN`, but no image tool appeared in this run. | `grok-plant-cell-python.png` |
| Claude Code 2.1.358 | **No.** Claude models output text only, and none of Claude Code's built-in tools (files, shell, web search and fetch, subagents) generates images. I did not run this prompt through Claude because this machine has no Claude subscription sign-in, and with a shell it would only repeat Grok's draw-with-Python workaround. | Claude Code tools reference, https://code.claude.com/docs/en/tools-reference |

So "art" is possible only for students who sign in with ChatGPT (Codex). Claude and Grok users
would get diagrams (Excalidraw) and videos but no generated pictures.
