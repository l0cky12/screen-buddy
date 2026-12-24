# Screen Buddy

Ask a question about what you see. Screen Buddy draws the answer over a screenshot, reads it aloud on request and lets you turn a 3D model to see another angle.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fl0cky12%2Fscreen-buddy&root-directory=apps%2Fweb&project-name=screen-buddy&repository-name=screen-buddy)

[Try locally](#run-the-web-app) · [Install on Windows](#install-on-windows) · [Set up an AI provider](#use-openai-or-anthropic) · [Contribute](CONTRIBUTING.md)

![Screen Buddy explaining why Earth's inner core is solid, with a numbered note, a circle around the core and a highlighted label](docs/lesson.webp)

## Try a lesson first

Open the web app. The first lesson explains why Earth’s inner core stays solid at about 5,500°C. It needs no login, key or permission.

1. Select **Solid iron** on the diagram to open its note. Try **Hide marks** to check the original. Use **Expand image** for details. Zoom with the + and − buttons, then drag or scroll to pan.
2. Ask “Why is the outer core liquid?” and watch the marks move. Select the suggested question to work through the lesson, including how scientists use seismic waves to study Earth. **Read aloud** speaks the answer when a voice is available.
3. Open **View in 3D**. Drag the cutaway, use the arrow keys or press the rotation buttons. **Home** resets the angle. **Explore models** also has a cube, a square pyramid, a sphere, a cylinder, a cone and a schematic atom.
4. Switch to **Math** to find the roots of a quadratic, **Code** to fix a Python loop or **Apps** to share notes with read-only access.

Demo mode uses keywords to match questions to 19 built-in explanations. On your own screenshot it can mark a spot or show a model. Choose a provider for questions that need the image interpreted. After the first visit to a production build, browsers that allow service workers can reopen the lessons offline. The cache contains the app shell, fonts, model texture and sample images.

## Run the web app

Use Node.js 24 and npm. Run these commands in the repository root.

```sh
git clone https://github.com/l0cky12/screen-buddy.git
cd screen-buddy
npm ci
npm run dev
```

Visit [localhost:3000](http://localhost:3000). For a production build, stop the dev server, run `npm run build` and then `npm start`. The build creates the offline worker after Next.js finishes.

### Use your screen

- Select **Share screen** to open the browser picker. Choose a tab, window or screen. Screen Buddy requests video only. **Capture frame** freezes one still and stops sharing. Sending a question during the preview also captures one frame and stops sharing.
- **Upload image**, paste or drop a PNG, JPEG or WebP up to 15 MiB. Screenshots are converted to JPEG with a maximum long edge of 1,920 pixels.
- In demo mode, tap the image or select it with Tab. Arrow keys move the spot by 5% of the image. Hold Shift for 1% steps, or press Home to center it. Choose **Mark this spot** to see the annotation. **Clear image** drops the screenshot and draft and reopens your previous lesson.
- Type a question or select the microphone to dictate an editable draft. Press Enter to send or Shift+Enter for a new line. There is no automatic submission after dictation.
- Use a supported browser on HTTPS or localhost for sharing. If the picker or microphone is unavailable, upload a screenshot and type. Browser and operating system speech services may process audio or text online.

## Use OpenAI or Anthropic

Open **Demo mode** beside Buddy and select a provider. Each question sends the current image and question. Hide private details before you send. Each request stands on its own.

| Mode                | Where the image goes                                                  | Where the key lives                                                                                                     |
| ------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Demo                | Stays on the device                                                   | No key                                                                                                                  |
| Web with your key   | The site forwards one still and the question to the selected provider | In memory unless you opt into plain-text browser storage. The browser sends it to the site in the Authorization header. |
| Web with a host key | The same site forwards the request using its configured key           | Server environment only                                                                                                 |
| Windows app         | The app sends one still and the question to the selected provider     | Windows Credential Manager, until you select **Forget saved key**. The app's pages cannot read a saved key back.        |

Use your own key only on a site you trust. On a private device you can select **Remember key on this device** in the web app. **Forget saved key** removes the stored copy. If the key is active, Buddy cancels the current request and switches to demo mode. A provider may already have received the request. Reloading the web app always starts in demo mode. The Windows app reopens with the provider you chose last. The app does not save a screenshot history or cache API replies. Provider charges and data policies apply.

### Configure a host key

This is optional. For local development, copy [`.env.example`](.env.example) to `apps/web/.env.local`, fill in the values you need and restart the server. Never commit the local file or prefix a key with `NEXT_PUBLIC_`.

| Server variable                | Purpose                                               | Default            |
| ------------------------------ | ----------------------------------------------------- | ------------------ |
| `OPENAI_API_KEY`               | Allow visitors to use OpenAI without their own key    | Unset              |
| `ANTHROPIC_API_KEY`            | Allow visitors to use Anthropic without their own key | Unset              |
| `SCREEN_BUDDY_OPENAI_MODEL`    | OpenAI Responses model with image input               | `gpt-6-luna`       |
| `SCREEN_BUDDY_ANTHROPIC_MODEL` | Anthropic Messages model with image input             | `claude-haiku-5-5` |

A visitor’s key takes priority. Model overrides apply to both key sources on the web. The Windows app uses the default models.

Anyone who can reach the endpoint can spend a configured host key. The app limits host-key requests to 10 per client and 60 total per minute, with four running at once. These limits reset with each process. Instances do not share them, and forwarded client addresses can be unreliable. For a public site, leave host keys unset or add access controls, shared rate limits and a provider spending cap.

## Deploy with Vercel

Use the button above or import the full repository in Vercel.

1. Choose `apps/web` as the **Root Directory** and **Next.js** as the framework. Include files outside the root directory so the build can read the workspace lockfile and both shared packages.
2. Select Node.js 24. Keep the default install and output settings. [The project configuration](apps/web/vercel.json) runs `npm run build` in the web app.
3. Leave environment variables empty for demo mode and visitor keys. To offer a host key, set the server variables above for the intended environments in Vercel.
4. After deploying, check that the first lesson opens and that `/api/explain` returns only the names of configured providers. Without keys, expect `{"providers":[]}`.

## Install on Windows

You need an x64 PC with Windows 10 or 11. The lessons, 3D models and demo mode are part of the app and work without a network, a login or a key.

1. Sign in to GitHub and open [Release Windows runs](https://github.com/l0cky12/screen-buddy/actions/workflows/release-windows.yml). Choose a successful run for a tag or commit you trust.
2. In **Artifacts**, download one package and extract the ZIP.
   - **screen-buddy-windows-nsis** has the `.exe` installer. It installs for your account and needs no administrator.
   - **screen-buddy-windows-msi** has the `.msi` package. It installs for everyone on the PC and asks for an administrator.
3. Run the installer. The packages are not signed, so SmartScreen can show “Windows protected your PC”. If you trust the source, select **More info** and then **Run anyway**.
4. Start **Screen Buddy** from the Start menu.

Windows 11 includes the [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) that draws the app, and most Windows 10 PCs have it. If it is missing, the installer runs Microsoft's setup for it, which needs an internet connection.

To remove the app, open **Settings**, **Apps** and **Installed apps**. Saved keys stay in Credential Manager. To remove them, select **Forget saved key** before you uninstall, or select **Delete the application data** in the `.exe` uninstaller.

### Use the Windows app

The Buddy window has the same lessons, models and questions as the web app. The pill floats above your other apps. Drag it by the Buddy label.

| To do this                            | Use this                                                                                             |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Capture the screen your pointer is on | **Ctrl+Shift+Space** or **Capture**. Buddy leaves its own windows out of the picture.                |
| Ask about the capture                 | Type or dictate in the panel, check the picture and send it. Nothing is sent before that.            |
| Draw the answer over your screen      | It appears after an answer in the pill. In the Buddy window, select **Show on screen**.              |
| Remove the marks                      | Press **Esc** in any app or select **Hide marks**. **Clear** also discards the screenshot.           |
| Continue in the Buddy window          | Select the window button on the pill. The screenshot and answer come along.                          |
| Hide or show the pill                 | Select **Floating pill** at the top of the Buddy window.                                             |
| Choose a provider or enter a key      | Open **Buddy settings** from either window.                                                          |
| Quit                                  | Select the power button on the pill. Closing one window keeps the app open while the other is there. |

Clicks and typing go through the marks to the app underneath. Marks stay at the captured coordinates, so capture again after you scroll or move the window. Each capture covers one display, and the marks return to that display at its own scale.

If another app owns **Ctrl+Shift+Space**, Buddy says so and the **Capture** button still works. Close the other app and select **try again**. Protected content and exclusive fullscreen apps can give a black picture.

Reading aloud uses the voices installed in Windows. Dictation uses Windows speech recognition, which needs microphone access and **Online speech recognition** in the Windows privacy settings. Microsoft processes that audio.

The workflow builds and tests both packages on `v*` tags, manual runs and pull requests that change desktop inputs. It uploads them to the run. It does not publish a GitHub Release. If there is no available artifact, a maintainer can run the workflow manually or you can [build locally](CONTRIBUTING.md#desktop-builds).

### Other desktops

Windows capture uses GDI. On Wayland, including Hyprland, it tries `grim` and then the XDG Screenshot portal. On X11 it tries `scrot` and then the portal. On macOS it uses `screencapture`, which requires Screen Recording permission. Compositor rules can limit hotkeys, overlay placement and click-through on Wayland. Mixed display scales can affect alignment. Linux and macOS are development targets.

## How the parts fit

| Path                                         | Responsibility                                                                                     |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| [apps/web](apps/web)                         | Next.js App Router, screen sharing, lessons, uploads and the server endpoint                       |
| [apps/desktop](apps/desktop)                 | Tauri 2, the Buddy window, the pill, the overlay, capture, key storage and provider requests       |
| [packages/annotations](packages/annotations) | Strict TypeScript and Zod schemas, model prompt, provider adapters and deterministic lessons       |
| [packages/ui](packages/ui)                   | The study screen both apps show, SVG marks, callouts, Canvas models, speech and settings           |
| [e2e](e2e)                                   | Production browser tests, accessibility checks and desktop UI tests with a simulated native bridge |

`GET /api/explain` lists available host providers. `POST /api/explain` accepts JSON with `provider`, `question` and `image` plus an optional `Authorization: Bearer …` header. The image is a base64 PNG, JPEG or WebP data URL. The server checks the media signature, caps the request at 3,208,192 bytes and validates the provider response before returning `{ answer, annotations }`.

The [annotation protocol](packages/annotations/src/index.ts) uses fractions of the image, with `(0, 0)` at the top left and `(1, 1)` at the bottom right. It accepts `pointer`, `arrow`, `circle`, `box`, numbered `card` notes and one optional `model3d`. The overlay scales with the displayed image. Models use local geometry and a bundled Earth texture.

See [CONTRIBUTING.md](CONTRIBUTING.md) for test commands, manual checks and build prerequisites.

## License and credits

Screen Buddy is an independent project under the [MIT License](LICENSE). The cutaway uses public-domain coastlines from [Natural Earth, 1:50m land](https://www.naturalearthdata.com/downloads/50m-physical-vectors/50m-land/). Terrain colors and interior layers are illustrative. The interface uses [DM Sans](https://github.com/googlefonts/dm-fonts) via Fontsource and [Lucide icons](https://lucide.dev/license). Both builds include [license notices](apps/web/public/notices.txt).
