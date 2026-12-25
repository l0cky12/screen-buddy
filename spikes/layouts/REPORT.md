# Phase 0 spike: three workspace layouts

Three throwaway prototypes of the study workspace, each driven through the same four tasks by Playwright at 1280x800. All three use the real contract in `packages/workspace` (Zod schemas, `createWorkspaceStore`, `memoryFileSystem`) and a fake AI that streams a canned answer. No model is called.

- **A. sidebar**: topic list on the left, a drop zone and source list in the middle, chat on the right. `?layout=sidebar`
- **B. canvas**: one scrollable board. Files, chat and diagrams are cards at fixed spots. `?layout=canvas`
- **C. notebook**: a document (files, notes, diagrams) as the main surface, chat in a side panel. `?layout=notebook`

Tasks, identical everywhere: (1) create the topic "Cell biology", (2) drop a PDF and a photo with a real `DataTransfer` carrying `File`s, (3) ask "What does the mitochondria do?" and watch the canned answer stream, (4) make a diagram.

## Results

Counts come from a `meter()` wrapper in `layouts.spec.ts`. Every user action goes through it, so the numbers are measured, not tallied by hand. A "step" is one user action: click, fill, or one whole drop gesture (dragenter, dragover, drop). Cells are **clicks / steps**.

| Layout | 1 Create topic | 2 Drop files | 3 Ask question | 4 Make diagram | Total (clicks / steps) | Answer fully visible | Diagram fully visible | Tabs to "Choose files" |
|---|---|---|---|---|---|---|---|---|
| sidebar | 1 / 2 | 0 / 1 | 1 / 2 | 1 / 1 | **3 / 6** | yes | yes | 2 |
| canvas | 1 / 2 | 0 / 1 | 1 / 2 | 1 / 1 | **3 / 6** | **no** | **no** | 3 |
| notebook | 1 / 2 | 0 / 1 | 1 / 2 | 1 / 1 | **3 / 6** | **no** | **no** | 1 |

- "Fully visible" means the whole answer or diagram is on screen at 1280x800 with no scrolling of the page, the board or the chat box. It is measured with bounding boxes against the viewport and, for the answer, the chat box.
- "Tabs to Choose files" counts Tab presses from the "Create topic" button. Every drop zone has a "Choose files" button, reachable by keyboard and tested: Enter opens the file chooser and a third file is added.

The click metric does not separate the layouts. These four tasks are too small for the arrangement to change the number of actions. The visibility columns are the only place the layouts differ.

### Accessibility (axe, after task 4)

| Layout | critical | serious | moderate | minor | Rule ids | Rules passed |
|---|---|---|---|---|---|---|
| sidebar | 0 | 0 | 0 | 0 | none | 38 |
| canvas | 0 | 0 | 0 | 0 | none | 42 |
| notebook | 0 | 0 | 0 | 0 | none | 41 |

No violations anywhere. "Rules passed" is there to show axe really ran. A tie on a plain-markup prototype says little: it shows these layouts have no structural accessibility flaw, not that the real app will stay clean. The spec fails on any critical or serious violation. Things that mattered: the scrollable chat log and the board both have `tabindex="0"` (otherwise `scrollable-region-focusable`), every input has a visible label, and results are announced in a `role="status"` line.

## Screenshots

After task 2 (files dropped) and after task 4 (diagram made). Taken as a student would see them, with no scrolling.

| | After dropping files | After making the diagram |
|---|---|---|
| sidebar | ![](screenshots/sidebar-2-after-drop.png) | ![](screenshots/sidebar-4-after-diagram.png) |
| canvas | ![](screenshots/canvas-2-after-drop.png) | ![](screenshots/canvas-4-after-diagram.png) |
| notebook | ![](screenshots/notebook-2-after-drop.png) | ![](screenshots/notebook-4-after-diagram.png) |

## What a first-time student would trip over

From my reading of the screenshots.

**sidebar**
- Everything for the task is on screen at once, and the order reads left to right: topic, files, question. That is the easiest to follow.
- "Make a diagram" sits under the question box, so it is easy to read as part of the chat form. I added spacing, but a diagram probably wants its own place once there are several.
- The topic list is the first thing, but a student who already has topics sees a form for making a new one above their list. That could be mistaken for the way to open a topic.

**canvas**
- The answer is clipped. The chat card's box is only about 200px tall, so the student has to scroll inside the card to read the end of the answer.
- "Make a diagram" is in the top bar, far from the files and chat it works on, and it is greyed out before a topic exists with nothing saying why.
- The new diagram lands at the bottom of the board and is cut off at 800px tall. The "Your diagram is ready" message is at the top, so a student sees a message about something they cannot see.
- Cards at fixed spots hide a lot of unbuilt work: moving, resizing, zooming and finding things again after a few topics.

**notebook**
- The diagram is below the fold, so the "ready" message appears before the thing it refers to. This is the same problem as canvas.
- The answer is clipped in the narrow side panel (380px) for the same reason as canvas, and the question box is truncated ("What does the mitochondria…").
- Three separate places to put things (files, notes, diagrams) in one scrolling page, plus a chat to the side. It is a lot to look at for someone who just wants to ask a question.
- The "Your notes" box saves when the student clicks away. That is invisible, and the status line does not say so.

How much of the canvas and notebook visibility result is real? Quite a lot of it comes from my sizes (a 200px chat box, a card placed at y=440, a 380px panel). Auto-scrolling to the new diagram and a taller chat box would probably close both gaps. The point is that sidebar did not need those fixes, because its two-column arrangement gave the answer and the diagram room by default.

## Contract friction (`packages/workspace`, not edited)

1. **`testing.ts` cannot load in a browser.** It imports `vitest` at the top (`describe`, `it`, `expect` for `fileSystemPortContract`), so `memoryFileSystem` drags in the test runner. I aliased `vitest` to a no-op shim in `vite.config.ts`. Splitting `memoryFileSystem` into its own file would remove the need.
2. **No update operation.** The store has `readTopic` and `writeTopic` (whole topic) only. Every change, such as adding a message or a diagram, is read, edit, write. Two overlapping changes (a streaming answer and a diagram, or two dropped files) would overwrite each other, so `workspace.tsx` has a promise queue to serialise them. The contract needs either an `update(id, fn)` that serialises or a version check on write.
3. **Sources need data the caller must compute.** A PDF needs `pageCount` and an image needs `width` and `height`. There is no ingest helper, so `ingest.ts` counts `/Type /Page` objects with a regex (a stand-in for pdf.js) and uses `createImageBitmap`. File type checking and the 50 MB limit also live there, and every real shell will need them again.
4. **No "streaming" message state.** An assistant message's `status` is `complete | cancelled | error`. The partial text of a streaming answer has no home in the contract, so it lives in component state (`draft`) and is lost on reload or topic switch.
5. **`provider` has no fake.** `providerIds` is `claude | codex | grok`, so the stub labels its answers `claude`. Tests and any offline mode want something like `"stub"` or an optional provider.
6. **Files are written before the topic knows about them.** `writeFile` stores the bytes, then a separate `writeTopic` attaches the `Source`. A failure or a closed window between the two leaves an orphan file with no way to clean it up.
7. **`listTopics` sorts by `updatedAt`, newest first.** Every message bumps `updatedAt`, so in the sidebar layout the active topic jumps around the list as you chat. A stable order (or a pinned one) is a UI need the contract does not serve.
8. **The contract only really describes layout A.** Topic, sources and a chat artifact map one to one onto the sidebar. Canvas needs a card position and size per artifact, and the contract has no place to store them (I hard-coded positions). Notebook wants a document that holds blocks and embeds diagrams inline, but `notes` is one flat `markdown` string and diagrams are separate artifacts with no way to reference them from the text, so my notebook shows diagrams in their own section instead.

## Recommendation

Build **A, the sidebar**. It is tied with the others on every number the tasks can measure: 3 clicks and 6 steps in total, zero axe violations, and a keyboard path to "Choose files" within 1 to 3 Tab presses. What separates it is that it is the only layout where the streamed answer (task 3) and the finished diagram (task 4) are fully visible at 1280x800 without scrolling (yes / yes, against no / no for canvas and notebook), and it is the only one the current contract describes without inventing new data: topic, sources and chat map directly, while canvas needs stored card positions and notebook needs inline embeds (friction item 8). Treat the evidence as modest. The click counts do not discriminate, the visibility gap comes partly from my prototype sizes, and nobody has used these yet, so the next step is a short test with a few real students on A that adds the cases these tasks skip: a second topic, five files, three diagrams. The notebook's notes area (and its "save when you click away" lesson) is worth keeping as a tab inside A rather than as a layout.

## Reproduce

From the repo root, in WSL:

```sh
cd spikes/layouts && npm install && cd ../..   # vite, react, @vitejs/plugin-react (playwright, axe, sharp, zod come from the root install)
npx playwright test -c spikes/layouts/playwright.config.ts
node spikes/layouts/report-tables.mjs          # prints the two tables above from results/*.json
```

The spec writes `results/<layout>.json` and `screenshots/<layout>-{2-after-drop,4-after-diagram}.png`. It starts Vite itself on port 4177 (or reuses one already running).

Environment note: the Playwright Chromium in this WSL install needs `libasound.so.2`, which was missing and could not be installed without sudo. I unpacked the Debian `libasound2t64` package into `~/.local/asound-pkg` and ran with `LD_LIBRARY_PATH=$HOME/.local/asound-pkg/root/usr/lib/x86_64-linux-gnu`. On a normal machine `npx playwright install-deps chromium` fixes this.

## Files

- `src/workspace.tsx`: one store-backed controller shared by all layouts (the mutation queue lives here)
- `src/components.tsx`, `src/topics.tsx`: pieces every layout reuses (drop zone, source list, chat, diagram, topic form and list)
- `src/layouts/{Sidebar,Canvas,Notebook}.tsx`: the three arrangements (45, 51 and 66 lines)
- `src/ai-stub.ts`, `src/ingest.ts`, `src/vitest-shim.ts`: fake AI, file to `Source` conversion, browser shim for the contract's test helper
- `layouts.spec.ts`, `playwright.config.ts`, `report-tables.mjs`: the measurement
