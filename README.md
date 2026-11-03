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

Explore and steer Qwen3.5-4B in your browser. Includes neuron and concept recipes, baseline/steered comparisons, activity heatmaps, weight inspection, and word search. Prompts and inference stay on your device.

## Develop

Use Node 24+ (required by aexlint).

```sh
npm ci
npm run dev
```

Vite serves the app at `http://127.0.0.1:5173`. The interface works without loading a model. **Load model** requires WebGPU (recent Chrome or Edge) and downloads the 2.91 GB checkpoint from Hugging Face, cached by the browser after the first load.

## Workspace

The toolbar keeps layer navigation, inspection modes, model loading, and settings in reach. The canvas and inspector occupy separate regions: **Inspector** toggles selection details and steering, while **Search**, **Inspect**, and the activity modes open their controls in the same sidebar. Search methodology is available under **How these scores work**.

**Compare responses** expands the bottom pane without replacing the graph or recipe. The prompt and run controls stay visible when results are collapsed; collapsing does not clear the output or stop generation. Drag the pane dividers to resize, or focus a divider and use arrow keys; Home/End select the size limits and double-click restores the default.

On narrow screens the inspector replaces the graph rather than covering it. Close it or use **Inspector** to return to the graph. The selected-neuron label on the graph opens the inspector.

## Keep it small

Native JavaScript modules, HTML, and CSS; no UI framework, router, state library, or component library. Vite builds the app, Oxlint with aexlint checks the source, Oxfmt formats it, and Playwright handles browser checks and screenshots. All tooling is development-only. The canvas renderer stays imperative rather than passing hundreds of thousands of neurons through a component tree.

- `index.html`, `src/styles.css`: accessible page structure and responsive styling.
- `src/app.js`, `src/ui.js`: interactions, state wiring, inspection views, and steering controls.
- `src/workspace.js`: pointer and keyboard resizing for the docked panes.
- `src/state.js`: recipe schema, validation, persistence, samples, and undo.
- `src/scene.js`, `src/geometry.js`, `src/math.js`, `src/audio.js`: canvas rendering, navigation, and sound.
- `src/model.js`, `src/comparison.js`: model loading, streaming, cancellation, and intervention calculations.
- `vendor/qwen.js`: the existing bundled WebGPU inference engine, loaded only when requested. See [vendor notes](vendor/README.md).

Local storage keys and v1 recipe files remain compatible with the original single-page app. `window.neuronStudio` remains available for browser inspection; application modules use explicit imports.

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
