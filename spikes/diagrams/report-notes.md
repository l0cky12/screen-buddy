## Latency and cost (from the CLI runs)

| Model | Pipeline | Seconds per call p50 / p90 | Output tokens p50 |
|---|---|---|---|
| claude | M | 7 / 13 | 425 |
| claude | S | 23 / 31 | 2948 |
| codex | M | 13 / 19 | 196 |
| codex | S | 40 / 48 | 1457 |

Skeleton output costs 4 to 7 times the tokens and takes about 3 times as long. Both fit a student's subscription easily at one diagram per request, but a student waits 25 to 45 seconds instead of 7 to 15.

## What the numbers say

- **Render success is a tie.** All four model and pipeline runs rendered 20 of 20 with no extract, parse, convert, render, empty or fallback-image failures. This is partly by construction: the Mermaid prompt only allows diagram types that `mermaid-to-excalidraw` converts natively (flowchart, sequence, class, ER, state, gantt, quadrant, timeline). I did not test an unrestricted Mermaid prompt, where `mindmap`, `pie` and `journey` would fall back to an image.
- **Legibility separates them.** Skeleton: 40 of 40 legible. Mermaid: 32 of 40 legible (Claude 15, Codex 17). The 8 Mermaid failures are dense graphs that dagre lays out as spaghetti (circular flow of the economy and the three branches' checks and balances, for both models), plus diagrams that are not graphs: supply and demand (both models), the free-body incline (Claude) and the plot-structure pyramid (Claude). For supply and demand, Claude's Mermaid became a quadrant chart with scattered dots and Codex's became a node graph. Neither draws curves, axes or vectors. The skeleton pipeline drew real curves, axes and force vectors in both models.
- **Mermaid output is nearly all flowcharts.** 35 of 40 outputs are `flowchart`; the native sequence, class and timeline types appeared 4 times, quadrant once (wrongly). Long processes come out as very tall single chains, and wide trees come out so wide that text is small at fit-to-width (Codex `p18` and `p20`, Claude `p07`).
- **The skeleton prompt needed one fix, and Mermaid did not.** The first skeleton prompt left `points` off arrows. `convertToExcalidrawElements` then draws a 100 px stub that does not reach its target: 19 of 20 Claude diagrams had stubs (191 dangling arrow ends, ablation row `S-v1`). I confirmed in the browser that adding `points` fixes it, rewrote the prompt, and regenerated both models. The v1 Claude outputs are kept under `outputs/claude/skeleton-v1/` and scored as an ablation. The 4 Codex v1 outputs were also kept; I stopped that run once the cause was clear, so its row covers 4 diagrams, not 20. The Mermaid prompt was not tuned after seeing results, so Mermaid had less prompt effort than skeleton. A tuned Mermaid prompt (for example, "no more than 3 outgoing edges per node, `flowchart LR` for wide trees") may close some of the gap, but it cannot add curves or vectors.
- **The remaining skeleton flaws are minor.** Some side arrows start mid-edge (Krebs CO2 and NADH), one block straddles the incline line (Codex `p05`), a few labels touch a line. No skeleton diagram had overlapping boxes or text that overflowed its box in a way that hid content.

## Recommendation

**Use Pipeline S, the Excalidraw element skeleton, as the default.**

Evidence:
1. 40 of 40 legible against 32 of 40 for Mermaid, with the same 100% render rate.
2. It is the only pipeline that can draw what exam subjects need beyond flowcharts: axes and curves (supply and demand), force vectors (incline), timelines as a grid, comparison tables, hub-and-spoke maps. Mermaid failed or degraded on all of these.
3. The model places elements, so layouts stay compact and readable. Mermaid's automatic layout produced the tall chains, wide trees and tangles above, and the model cannot steer it.

Costs to accept: 4 to 7 times the output tokens and about 3 times the latency, and one prompt rule the model must follow (`points` on every arrow). I would also add a cheap guard in the app: validate the JSON, and if an arrow has `start` and `end` but no `points`, compute them from the two shapes' edges instead of showing a stub. That is untested here, but it removes the one failure mode this spike found. Keep Mermaid only as a fallback for a model that cannot produce valid skeleton JSON. Nothing in this sample needed that.

## What the workspace UI needs

- **Positions: the skeleton lets the model place everything.** It chooses x, y, width and height, so the UI should show the whole diagram on arrival (zoom to fit) and not assume a fixed canvas. Mermaid gives the model no position control; layout is automatic.
- **Zoom to fit and a minimum text size.** Wide trees are the readability risk in both pipelines. Fit-to-width makes small text, so the UI should fit to the canvas and let the student zoom.
- **Both pipelines end as the same editable Excalidraw elements.** Output is native rectangles, text bound inside containers, and arrows, with no images. 278 of 288 Claude Mermaid arrows and 219 of 237 Claude skeleton arrows are bound at both ends (the rest are intentional free arrows such as force vectors and axes), so dragging a box should keep its arrows attached. I verified the bindings in the converted elements, not by dragging in a live UI.
- **No re-layout after an edit in either pipeline.** The Mermaid source is not kept once converted, so editing a Mermaid-derived diagram is manual in the same way as a skeleton one. If "regenerate from text" is a feature, store the model's raw output next to the scene.
- **Fonts.** Renders used Excalidraw's bundled fonts served from the page's own origin. The Tauri app should ship them, not fetch from a CDN.
- **Claude and Codex both work headless.** Claude takes a real system prompt (`--system-prompt`). Codex has no system prompt flag, so the format instructions were prepended to the single prompt. Close stdin for `codex exec` or it hangs.

## Caveats

- One sample per prompt and model at default settings, 20 prompts. A difference of one or two diagrams is noise; 40 of 40 against 32 of 40 is not.
- The legibility check is one reviewer (an AI agent viewing each PNG), with the reason recorded per diagram in `results.json`. The heuristic lint columns (overlaps, text taller than its box, dangling arrows) only helped decide what to look at. They produce false positives, for example Mermaid text boxes that grow after layout.
- The two models are not compared in the headline. Each has its own rows, and they agree in direction.
- Codex output tokens include reasoning tokens.

## Rerun

```
cd spikes/diagrams
npm install                      # own node_modules, outside the workspaces
node generate.mjs                # Windows Node: calls claude and codex, skips cached outputs
node run.mjs                     # Node 24 in WSL Debian: renders, scores, writes results.json and REPORT.md
node review-add.mjs <model>/<pipeline> '{"p01":[1,"reason"]}'   # record visual-check verdicts in review.json
```
