# Proposed contract changes from workstream (c)

Workstream (c) builds on the Phase 0 contracts unchanged. Where those contracts do not cover a
need yet, this package uses a local shim. Each section below names the shim, the change that
would remove it, and the owner of the change.

## 1. An `art` artifact kind (owner: `packages/workspace`)

**Today:** `savePicture` in `src/artifacts.ts` saves a generated picture as an `image` source.
That source is valid under the current schema, and `removeUnusedFiles` keeps its file. But a
picture the AI made is an output, not study material. As a source, it can be sent back to the AI
as input, and it shows in the source list instead of the student's work.

**Proposal:** add this member to `artifactSchema`:

```ts
z.strictObject({
  ...artifactBase,
  kind: z.literal("art"),
  file: fileOf(imageMediaTypes),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  /** What the student asked for, so the picture can be made again. */
  prompt: z.string().max(4000),
  /** Only Codex makes pictures today. Keep the field so other providers can join later. */
  provider: z.enum(providerIds),
}),
```

**Migration:** change `savePicture` to write this artifact instead of a source. No stored data
needs to move, because no workspace has shipped with pictures.

## 2. Tool events in `AiEvent` (owner: `packages/ai`)

**Today:** `AiEvent` carries only `text`, `done`, and `error`. A Codex image-generation run
reports the picture only as an `item.completed` event with an `image_generation` tool call, and
the thread id is in `thread.started`. `src/art.ts` wraps the `Spawn` with `teeStdout` and reads
those raw lines itself (`readArtTranscript`). This duplicates part of the Codex adapter's
parsing.

**Proposal:** add one event that the Codex adapter emits:

```ts
| { type: "image"; threadId: string }
```

The adapter already parses each JSON line, so the change is a few lines there. `makePicture`
would then use `ask()` alone, and `teeStdout` and `readArtTranscript` would be deleted. The
recorded transcript `fixtures/codex/art.json` can move to `packages/ai/fixtures/codex/` as the
contract fixture for the new event.

## 3. Where Codex saves pictures (owner: `packages/ai` and `apps/desktop` setup)

**Today:** the Rust command `take_generated_image` reads
`<app local data>/profiles/codex/generated_images/<thread id>/`. This path depends on two
things that other workstreams own: the profile folder that `setup::prepare_dirs` makes, and the
Codex CLI's own `generated_images` layout (observed in Codex 0.180.0, and not documented).

**Proposal:** expose the Codex home folder in `Dirs`, or give the adapter a
`generatedImagesDir(threadId)` helper, so a Codex upgrade or a profile move breaks in one place.

## 4. Content Security Policy (owner: `apps/desktop`)

**Done in this branch, needs sign-off:** `tauri.conf.json` now has `media-src 'self' blob:`.
Without it, the WebView refuses to play the MP4 and captions, which the app holds as `blob:` URLs.

**Follow-up, not done:** Excalidraw 0.18 creates a `FontFace` for each of its bundled fonts the
first time it draws, with `https://esm.sh/...` URLs. The CSP blocks these, so Chromium logs one
error per font. Nothing breaks, because diagrams use the system font (`FONT_FAMILY.Helvetica`).
To use Excalidraw's hand-drawn fonts, copy the font files into the app and set
`window.EXCALIDRAW_ASSET_PATH` to that folder. The e2e test filters exactly these messages and
fails on any other CSP error.
