# Contributing to Screen Buddy

Start with a fresh checkout of your fork and a branch based on `main`. For a bug, include the operating system, browser or WebView version, display scale, steps, expected result and what happened. A built-in lesson or a synthetic screenshot makes a useful test case. Keep real screenshots, keys, browser traces and provider replies out of public reports.

## Set up the workspace

Use Node.js 24, npm and the root lockfile. Run commands in the repository root unless a step says otherwise.

```sh
npm ci
npx playwright install chromium
npm run dev
```

Open [localhost:3000](http://localhost:3000). Check the Earth example first. You can work on lessons, marks, models, uploads and screen sharing without a provider key. See the [provider guide](README.md#use-openai-or-anthropic) for optional configuration.

## Check a change

Stop the dev server before a production build. Next.js uses the same workspace for both. Run the checks in order.

```sh
npm run check
npm run test:e2e
```

The first command runs lint, TypeScript, Vitest, the Next.js production build and the Vite desktop frontend build. Playwright then starts both builds on local ports 18307 and 18308. Keep those ports free. Rebuild after a source change. The browser tests use synthetic images, fake speech and screen streams, and a simulated desktop bridge. They make no billable provider requests.

For changes to screen capture, speech, provider requests or offline support, check Firefox and WebKit too. The test server loads [a local provider fixture](e2e/provider-fixture.mjs) so a request that misses browser interception still stays local.

```sh
npx playwright install firefox webkit
npm run test:e2e -- --browser=firefox
npm run test:e2e -- --browser=webkit
```

| Task                                                      | Command                                 |
| --------------------------------------------------------- | --------------------------------------- |
| Check JavaScript and TypeScript lint rules                | `npm run lint`                          |
| Check all workspaces and test code                        | `npm run typecheck`                     |
| Run the unit suite                                        | `npm test`                              |
| Run one browser suite against built assets                | `npm run test:e2e -- e2e/study.spec.ts` |
| Format changed files                                      | `npx prettier --write path/to/file`     |
| Rebuild the four sample images after editing their source | `npm run samples`                       |

The production web build generates `apps/web/public/sw.js`. Test offline behavior in a fresh browser profile on localhost. Wait for the worker to install, disconnect the network, reload and open a different lesson. If you reuse that origin for development, unregister the worker in browser developer tools first.

### Lessons and annotations

- Edit [the sample renderer](scripts/samples.mts) and [the lesson data](packages/annotations/src/demo.ts) together. The renderer uses the local DM Sans font, Chromium and Sharp. Review the generated WebP images before committing them.
- Keep positions relative to the image. A mark at `x: 0.5, y: 0.5` belongs in the center even if the image has empty space around it. Check a small phone, a wide screen and the expanded preview.
- For a new mark, update [the schema and prompt](packages/annotations/src/index.ts), [the shared renderer](packages/ui/src/Overlay.tsx) and the tests. Include valid and invalid examples. Give the student a text explanation that works without the mark.
- Use local geometry and textures for 3D examples. Test pointer drag, keyboard rotation, reset, reduced motion and return of focus when the dialog closes.
- Use fake keys and mock the provider transport in tests. Keep host credentials in the server route. The offline cache must exclude API responses and user images.

## Desktop builds

Install stable Rust with Cargo, rustfmt and Clippy. Follow the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your platform.

| System      | What you need                                                                                                                                                                                       |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows x64 | Microsoft C++ Build Tools with the Desktop development with C++ workload, the Windows SDK, MSVC Rust and WebView2. For MSI packaging enable the Windows VBSCRIPT optional feature if it is missing. |
| Linux       | GTK 3, WebKitGTK 4.1, libxdo and librsvg development packages. For capture install `grim` on Wayland or `scrot` on X11, or use a desktop portal with a Screenshot backend.                          |
| macOS       | Xcode Command Line Tools and Screen Recording permission for the host.                                                                                                                              |

`npm run desktop` starts Vite on port 1420 and opens the Buddy window and the pill. Each window has its own page in `apps/desktop`. The pages call the Rust commands through [native.ts](apps/desktop/src/native.ts). Rust owns the state both windows show and sends the provider requests, so a saved key never reaches a page. For changes to capture, shortcuts, window placement or the bridge, run the native checks too.

```sh
cargo fmt --manifest-path apps/desktop/src-tauri/Cargo.toml --check
cargo clippy --locked --manifest-path apps/desktop/src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml
```

On Windows, run `npm run package:windows`. It builds both installers under `apps/desktop/src-tauri/target/release/bundle/` in the `nsis` and `msi` folders. The first build downloads bundling tools.

The smoke test installs a package, tries a lesson, a capture and the overlay in the installed app, then uninstalls it. It stops if Screen Buddy is already installed. Use the MSI from an elevated prompt.

```sh
node --experimental-strip-types scripts/smoke-windows.mts path/to/installer
```

The [Windows workflow](.github/workflows/release-windows.yml) runs the native checks, the same packaging command and the smoke test for both packages. The version comes from [apps/desktop/package.json](apps/desktop/package.json). Raise it with the one in `Cargo.toml` for a release, because the installers use it to recognise an upgrade.

For a release executable without installers, run this on the host you want to test.

```sh
npm run tauri -w @screen-buddy/desktop -- build --ci --no-bundle -- --locked
```

### Manual desktop check

1. Use a test desktop with a blank text editor and a short line of sample text. Keep private windows and notifications off the display you capture.
2. Drag the pill, switch focus to the editor and press Ctrl+Shift+Space. Confirm that the preview shows the editor without the pill or the Buddy window.
3. Pick a word in the preview and choose **Mark this spot**. Collapse the panel. Click through the overlay and type in the editor. Check that the mark points to the word. Press Esc and check that the marks go away.
4. Move the editor and retake the screenshot. Check that the previous marks stay hidden. Open the Buddy window from the pill and check that the screenshot comes along. Select **Show on screen**.
5. Close the Buddy window and open it again from the pill. Start the app a second time and check that the running one comes forward. Open a 3D model, rotate it, clear the screenshot and quit.
6. On Windows, repeat steps 2 and 3 at 100% and 150% scaling, and on a second display with a different scale. Capture each display and check that the marks line up on it.
7. For changes to keys, save a fake key, restart and check that settings still list it. Then forget it and check that Credential Manager has no **Screen Buddy** entry.

For an X11 test, use a compositing window manager so transparent areas show the underlying app. If only the moving parts of the overlay appear, check whether your session sets `WEBKIT_DISABLE_DMABUF_RENDERER=1`. We reproduced this on Xvfb and restored normal drawing by leaving the variable unset.

## Open a pull request

Describe the behavior change and the checks you ran. Include a before and after image for a visual change using a sample lesson. Mention the platforms you could not test. Keep generated build directories, local environment files and recordings out of the diff. Changes to dependencies should include the corresponding lockfile.

Contributions use the [MIT license](LICENSE). Keep the source and license of any new media with the contribution.
