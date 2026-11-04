---
title: Neuron Studio
emoji: 🧠
colorFrom: purple
colorTo: pink
sdk: static
app_build_command: npm ci && npm run build
app_file: dist/index.html
pinned: false
thumbnail: https://cdn-uploads.huggingface.co/production/uploads/61b253b7ac5ecaae3d1efe0c/eHaaBMm5eo5YYYu64P-Wf.png
---

# Neuron Studio

Explore and steer Qwen3.5-0.8B or Qwen3.5-4B in your browser. Includes neuron and concept recipes, baseline/steered comparisons, activity heatmaps, weight inspection, and word search. Prompts and inference stay on your device.

## Develop

Use Node 24+ (required by aexlint).

```sh
npm ci
npm run dev
```

Vite serves the app at `http://127.0.0.1:5173`. The interface works without loading a model. **Load model** requires WebGPU (a supported device with recent Chrome or Edge), on HTTPS or localhost. Checkpoints download from Hugging Face only when requested and are cached by the browser.

Choose a model in **Workspace options → Model**:

| Model                | Download | Layers × neurons | Context limit |
| -------------------- | -------- | ---------------- | ------------- |
| Qwen3.5-0.8B         | 559 MB   | 24 × 3,584       | 2,048 tokens  |
| Qwen3.5-4B (default) | 2.91 GB  | 32 × 9,216       | 8,192 tokens  |

Both use `UD-Q4_K_XL`. The smaller model uses a 64 × 56 neuron grid and a shorter context to reduce memory use; the download size is not its total GPU memory requirement. Device support and available memory still determine whether it can run. Model selection reloads the page without automatically loading weights. Recipes, selected neurons, prompts, and settings are saved separately per model; existing 4B storage remains unchanged. Recipes cannot be imported across models, and the bundled neuron samples apply only to 4B. Open `/?model=0.8b` to select the smaller model directly.

### Android over HTTP, without HTTPS

Android Chrome permits WebGPU on `http://localhost`, but not an HTTP LAN or Tailscale address. An ADB reverse tunnel lets the phone reach this development server through its own localhost without disabling browser security. Inference still runs on the phone.

Start `npm run dev`. Connect an authorized phone over USB, or enable **Developer options → Wireless debugging**. For wireless debugging, pair once with `adb pair PHONE_IP:PAIRING_PORT` if necessary, then connect using the separate address/port on the main Wireless debugging screen:

```sh
adb connect PHONE_IP:CONNECT_PORT
adb reverse tcp:5173 tcp:5173
```

For an authorized USB connection, only the `adb reverse` command is needed. With multiple devices, use `adb -s DEVICE` for the reverse command. Open **`http://localhost:5173/?model=0.8b`** in Chrome on the phone, then tap **Load model**. Keep ADB connected; reconnect and recreate the tunnel after a disconnect. Wireless debugging may change its port. Only pair trusted computers, and disable wireless debugging when finished. To remove just this tunnel, run `adb reverse --remove tcp:5173`.

## Workspace

The single header contains model loading, **Details**, **Steering**, and **Workspace options** (the three-dot menu). Samples, clear steering, settings, sound, and other actions are grouped in that menu; camera controls and runtime details expand separately. Layer navigation, neuron selection, and strength share compact controls beside the graph; the layer picker also has previous/next buttons.

**Details** toggles the left pane, where Search, Inspect, and activity tools can be enabled together. **Steering** toggles the recipe on the right. Both panes can stay open together, alongside comparison results, and collapse or resize independently. Search methodology is available under **How these scores work**.

Concepts start as compact summaries; expand each independently to edit its curve. New concepts open for editing, and collapsing never changes their values. Add and recipe actions stay below the scrolling recipe list. **Selected neuron strength** changes only the selected neuron, adding it to the recipe if needed.

**Compare responses** expands the bottom pane without replacing the graph or recipe. The prompt and run controls stay visible when results are collapsed; collapsing does not clear the output or stop generation. Drag the pane dividers to resize, or focus a divider and use arrow keys; Home/End select the size limits and double-click restores the default.

On narrow screens, open side panes stack below the graph in a scrollable workspace rather than replacing it. **Details** and **Steering** still toggle independently; opening one does not close the other. When the graph is mostly scrolled away, a compact selection summary and **Back to graph** keep its context accessible without closing panes or results. Long recipes scroll within Steering so its actions remain in reach.

## Keep it small

Native JavaScript modules, HTML, and CSS; no UI framework, router, state library, or component library. Vite builds the app, Oxlint with aexlint checks the source, Oxfmt formats it, and Playwright handles browser checks and screenshots. All tooling is development-only. The canvas renderer stays imperative rather than passing hundreds of thousands of neurons through a component tree.

- `index.html`, `src/styles.css`: accessible page structure and responsive styling.
- `src/app.js`, `src/ui.js`: interactions, state wiring, inspection views, and steering controls.
- `src/workspace.js`: pointer and keyboard resizing for the docked panes.
- `src/models.js`: checkpoint profiles and URL-selected model dimensions.
- `src/state.js`: model-specific recipe schema, validation, persistence, samples, and undo.
- `src/scene.js`, `src/geometry.js`, `src/math.js`, `src/audio.js`: canvas rendering, navigation, and sound.
- `src/model.js`, `src/comparison.js`: model loading, streaming, cancellation, and intervention calculations.
- `vendor/qwen.js`: the existing bundled WebGPU inference engine, loaded only when requested. See [vendor notes](vendor/README.md).

The original 4B local storage key and v1 recipe files remain compatible with the single-page app; smaller-model state uses a separate key. `window.neuronStudio` remains available for browser inspection; application modules use explicit imports.

## Check

```sh
npm run format:check
npm run lint
npm test
npx playwright install chromium
npm run test:ui
npm run shot -- map steering+word activity
```

`npm run format` applies Oxfmt; `npm run format:check` checks without writing. `.oxfmtrc.json` keeps the existing 110-column style and excludes the vendored engine, generated output, dependencies, browser artifacts, and lockfile.

`npm run lint` runs Oxlint with all nine aexlint syntax rules. Oxlint correctness checks are errors; aexlint readability findings and the existing expression-style control flow (`no-unused-expressions`) are warnings. Use `npm run lint -- --deny-warnings` for a strict run. Vendored code, build output, dependencies, and browser artifacts are excluded in `.oxlintrc.json`. Type-aware aexlint rules are not enabled for this plain-JavaScript project. Oxlint is pinned to aexlint's supported version.

`npm test` covers recipe validation/history, geometry, and steering calculations with Node's test runner. `test:ui` builds and exercises the actual app on desktop and mobile, including persistence and recipe import/export; it also checks that no model code or remote resources load at startup. It does not download the checkpoint or verify GPU inference.

Set `CHROMIUM_PATH=/path/to/chromium` to use an existing browser instead. Screenshots default to `/tmp/neuron-shots`; `--size=390x844` and `--out=...` override the viewport and destination.

## Build

```sh
npm run build
npm run preview
```

Serve **`dist/`**, not the source checkout, on any static host. Asset URLs are relative so subdirectory hosting works. The README frontmatter configures a build for Hugging Face Static Spaces; no server backend is needed. The large, separately loaded inference chunk produces Vite's bundle-size warning by design. No deployment is performed by these commands.
