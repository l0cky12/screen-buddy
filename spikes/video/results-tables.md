### Per-item results

| pipeline | topic | rendered | render s (excl. TTS) | TTS s | duration s | narration | in sync | note |
|---|---|---|---|---|---|---|---|---|
| H (canvas, offline render) | photosynthesis | yes | 20.1 | 2.7 | 41.1 | yes | yes (audio 6/6, picture 6/6) |  |
| H (canvas, offline render) | mitosis | yes | 19.8 | 1.2 | 50.3 | yes | yes (audio 7/7, picture 7/7) |  |
| H (canvas, offline render) | newton2 | yes | 15.0 | 1.2 | 38.7 | yes | yes (audio 7/7, picture 7/7) |  |
| H (canvas, offline render) | ww1 | yes | 23.4 | 0.9 | 44.4 | yes | yes (audio 6/6, picture 6/6) |  |
| H (canvas, offline render) | binary-search | yes | 17.2 | 1.6 | 38.8 | yes | yes (audio 6/6, picture 6/6) |  |
| H (canvas, in-app real-time) | photosynthesis | yes | 48.1 | 4.9 | 42.4 | yes | NO (audio 0/6, picture 5/6) |  |
| H (canvas, in-app real-time) | mitosis | yes | 55.6 | 2.6 | 51.5 | yes | NO (audio 0/7, picture 7/7) |  |
| H (canvas, in-app real-time) | newton2 | yes | 42.9 | 1.6 | 40.2 | yes | NO (audio 0/7, picture 7/7) |  |
| H (canvas, in-app real-time) | ww1 | yes | 48.4 | 1.5 | 45.8 | yes | NO (audio 0/6, picture 6/6) |  |
| H (canvas, in-app real-time) | binary-search | yes | 42.9 | 2.0 | 40.2 | yes | NO (audio 0/6, picture 5/6) |  |
| R (Remotion) | photosynthesis | yes | 47.7 | 2.1 | 42.0 | yes | yes (audio 8/8, picture 7/8) |  |
| R (Remotion) | mitosis | yes | 45.7 | 1.6 | 42.0 | yes | yes (audio 8/8, picture 8/8) |  |
| R (Remotion) | newton2 | yes | 46.4 | 2.0 | 44.0 | yes | yes (audio 8/8, picture 8/8) |  |
| R (Remotion) | ww1 | yes | 53.2 | 1.6 | 45.0 | yes | NO (audio 6/8, picture 8/8) |  |
| R (Remotion) | binary-search | yes | 39.7 | 0.7 | 43.0 | yes | yes (audio 7/7, picture 7/7) |  |
| K (Manim) | photosynthesis | yes | 21.8 | 1.4 | 40.1 | yes | NO (audio 7/7, picture 3/7) |  |
| K (Manim) | mitosis | yes | 21.2 | 1.3 | 40.2 | yes | yes (audio 8/8, picture 8/8) |  |
| K (Manim) | newton2 | yes | 19.2 | 2.0 | 43.0 | yes | yes (audio 7/7, picture 6/7) |  |
| K (Manim) | ww1 | yes | 30.1 | 1.4 | 44.0 | yes | NO (audio 6/8, picture 8/8) |  |
| K (Manim) | binary-search | yes | 19.0 | 1.4 | 38.6 | yes | yes (audio 7/7, picture 6/7) |  |

### Per-pipeline summary

| pipeline | rendered / 5 | median render s | median render + TTS s | median duration s | in 20-45 s | narration present | narration in sync | median file MB |
|---|---|---|---|---|---|---|---|---|
| H (canvas, offline render) | 5/5 | 19.8 | 21.0 | 41.1 | 4/5 | 5/5 | 5/5 | 0.8 |
| H (canvas, in-app real-time) | 5/5 | 48.1 | 49.9 | 42.4 | 3/5 | 5/5 | 0/5 | 1.9 |
| R (Remotion) | 5/5 | 46.4 | 48.4 | 43.0 | 5/5 | 5/5 | 4/5 | 2.6 |
| K (Manim) | 5/5 | 21.2 | 22.5 | 40.2 | 5/5 | 5/5 | 3/5 | 1.4 |

### Install footprint (measured)

```json
{
  "measured_at": "2026-12-24T19:03:07.8455305-06:00",
  "unit": "MiB unless specified",
  "voices": [
    "Microsoft David Desktop",
    "Microsoft Zira Desktop"
  ],
  "node_exe": 95.31,
  "ffmpeg_with_all_sibling_dlls": 27.08,
  "h": {
    "player_bytes": 10735,
    "harness_only_playwright": 13.5,
    "export_with_host_webview": 27.09,
    "export_with_node_playwright": 135.9
  },
  "r": {
    "modules_including_browser_and_compositor": 490.38,
    "chrome": 302.95,
    "compositor": 28.44,
    "excluded_build_cache": 1282.85,
    "total": 585.7
  },
  "k": {
    "venv_after_render": 304.7,
    "managed_python": 61.37,
    "latex_on_path": false,
    "total_with_node_mixer": 488.46,
    "total_with_native_host": 393.15
  }
}
```
