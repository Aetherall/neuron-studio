import assert from "node:assert/strict";
import { access, readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { chromium } from "playwright";
import { preview } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const recipe = (page) => page.evaluate(() => window.neuronStudio.getRecipe());
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("neuron-studio-v1")));

async function openSteering(page) {
  if (!(await page.locator("#inspector").isVisible())) {
    await page.locator("#inspector-toggle").click();
  }
}

async function recipeAction(page, action) {
  await openSteering(page);
  await page.locator("#recipe-menu-button").click();
  await page.locator(`#${action}`).click();
}

async function assertInspector(page, open) {
  assert.equal(await page.locator("#inspector").isVisible(), open);
  assert.equal(await page.locator("#steering-panel").isVisible(), open);
  assert.equal(await page.locator("#inspector-toggle").getAttribute("aria-expanded"), String(open));
  assert.equal(await page.locator("#expand-panel").getAttribute("aria-expanded"), String(open));
  assert.equal(await page.locator("body").evaluate((body) => body.classList.contains("panel-open")), open);
}

async function assertResults(page, open) {
  assert.equal(await page.locator("#comparison").isVisible(), open);
  assert.equal(await page.locator("#results-resize").isVisible(), open);
  assert.equal(await page.locator("#results-toggle").getAttribute("aria-expanded"), String(open));
  assert.equal(await page.locator("body").evaluate((body) => body.classList.contains("results-open")), open);
}

async function assertLayout(page) {
  if (await page.locator("#scene").isVisible()) {
    await page.waitForFunction(() => {
      const canvas = document.querySelector("#scene");
      const bounds = canvas.getBoundingClientRect();
      const ratio = Math.min(devicePixelRatio || 1, 2);
      return (
        bounds.width > 0 &&
        bounds.height > 0 &&
        canvas.width === Math.round(bounds.width * ratio) &&
        canvas.height === Math.round(bounds.height * ratio)
      );
    });
  }
  const layout = await page.evaluate(() => {
    const rect = (selector) => {
      const { x, y, width, height, right, bottom } = document.querySelector(selector).getBoundingClientRect();
      return { x, y, width, height, right, bottom };
    };
    return {
      width: innerWidth,
      height: innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      header: rect(".header"),
      toolbar: rect(".workspace-toolbar"),
      workspace: rect(".workspace"),
      graph: rect("#graph-stage"),
      canvas: rect("#scene"),
      inspector: rect("#inspector"),
      results: rect("#results-pane"),
      panelOpen: document.body.classList.contains("panel-open"),
    };
  });
  const within = (inner, outer, name) => {
    assert.ok(inner.width > 0 && inner.height > 0, `${name} has usable dimensions`);
    assert.ok(
      inner.x >= outer.x - 1 &&
        inner.y >= outer.y - 1 &&
        inner.right <= outer.right + 1 &&
        inner.bottom <= outer.bottom + 1,
      `${name} stays in its pane`,
    );
  };
  assert.ok(layout.scrollWidth <= layout.width, "no horizontal page overflow");
  assert.ok(layout.scrollHeight <= layout.height + 1, "no vertical page overflow");
  assert.ok(layout.header.bottom <= layout.toolbar.y + 1, "header and toolbar do not overlap");
  assert.ok(layout.toolbar.bottom <= layout.workspace.y + 1, "toolbar stays above workspace");
  assert.ok(layout.workspace.height >= 130, "workspace remains usable with results open");
  assert.ok(layout.workspace.bottom <= layout.results.y + 1, "results do not cover the workspace");
  assert.ok(layout.results.bottom <= layout.height + 1, "results stay in the viewport");
  if (layout.panelOpen) within(layout.inspector, layout.workspace, "inspector");
  if (layout.width <= 900 && layout.panelOpen) {
    assert.equal(await page.locator("#scene").isVisible(), false, "compact inspector replaces the graph");
    assert.ok(Math.abs(layout.inspector.width - layout.workspace.width) <= 1);
  } else {
    within(layout.canvas, layout.graph, "canvas");
    within(layout.graph, layout.workspace, "graph");
    if (layout.panelOpen) {
      assert.ok(layout.canvas.right <= layout.inspector.x, "inspector never overlays canvas");
      assert.ok(layout.canvas.width >= 300, "desktop graph remains usable beside inspector");
    }
  }
  return layout;
}

async function checkWorkspaceToggles(page, desktop) {
  await assertInspector(page, desktop);
  await assertResults(page, false);
  const initial = await assertLayout(page);
  if (desktop) await page.locator("#collapse-panel").click();
  await assertInspector(page, false);
  const expanded = await assertLayout(page);
  if (desktop) assert.ok(expanded.canvas.width > initial.canvas.width, "hiding inspector expands canvas");
  await page.locator("#inspector-toggle").focus();
  await page.keyboard.press("Enter");
  await assertInspector(page, true);
  await assertLayout(page);
  await page.locator("#collapse-panel").click();
  assert.equal(
    await page.locator("#inspector-toggle").evaluate((button) => button === document.activeElement),
    true,
  );
  await page.locator("#explore-menu-button").click();
  await page.locator("#expand-panel").click();
  await assertInspector(page, true);
  await page.locator("#collapse-panel").click();

  for (const [button, panel] of [
    ["#word-view", "#word-panel"],
    ["#neuron-card-view", "#neuron-card"],
    ["#activity-view", "#weight-info"],
    ["#weight-view", "#weight-info"],
  ]) {
    await page.locator(button).click();
    await assertInspector(page, true);
    assert.equal(await page.locator(button).getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator(panel).isVisible(), true);
    if (button === "#word-view") {
      const help = page.locator("#word-panel details");
      assert.equal(await help.getAttribute("open"), null);
      assert.equal(await help.locator("p").isVisible(), false);
      await help.locator("summary").click();
      assert.notEqual(await help.getAttribute("open"), null);
      assert.equal(await help.locator("p").isVisible(), true);
      await help.locator("summary").click();
    }
    await page.locator(button).click();
    await page.locator("#collapse-panel").click();
  }

  const outputs = page.locator("#baseline-output, #steered-output");
  const contents = await outputs.allTextContents();
  const outputNodes = await outputs.elementHandles();
  await page.locator("#results-toggle").focus();
  await page.keyboard.press("Enter");
  await assertResults(page, true);
  await assertInspector(page, false);
  const withResults = await assertLayout(page);
  assert.ok(withResults.canvas.height < expanded.canvas.height, "results reduce canvas height");
  const selected = await page.locator("#selected-neuron").textContent();
  await page.locator("#scene").focus();
  await page.keyboard.press("ArrowRight");
  assert.notEqual(await page.locator("#selected-neuron").textContent(), selected);
  await page.keyboard.press("ArrowLeft");
  assert.equal(await page.locator("#selected-neuron").textContent(), selected);
  await page.locator("#inspector-toggle").click();
  await assertResults(page, true);
  await assertInspector(page, true);
  await assertLayout(page);
  await page.locator("#results-toggle").click();
  await assertResults(page, false);
  await assertInspector(page, true);
  await page.locator("#results-toggle").click();
  assert.deepEqual(await outputs.allTextContents(), contents, "toggling panes preserves existing output");
  for (const node of outputNodes) {
    assert.equal(
      await node.evaluate((element) => element.isConnected),
      true,
      "output nodes are not replaced",
    );
    await node.dispose();
  }
  await page.locator("#results-toggle").click();
  if (!desktop) await page.locator("#collapse-panel").click();
  await assertLayout(page);
}

async function checkPaneResize(page) {
  await page.locator("#results-toggle").click();
  for (const spec of [
    {
      handle: "#inspector-resize",
      pane: "#inspector",
      dimension: "width",
      axis: "x",
      grow: "ArrowLeft",
      shrink: "ArrowRight",
      property: "--inspector-width",
    },
    {
      handle: "#results-resize",
      pane: "#results-pane",
      dimension: "height",
      axis: "y",
      grow: "ArrowUp",
      shrink: "ArrowDown",
      property: "--results-height",
    },
  ]) {
    const handle = page.locator(spec.handle);
    const size = async () => (await page.locator(spec.pane).boundingBox())[spec.dimension];
    const limits = await page.evaluate((dimension) => {
      if (dimension === "width")
        return {
          min: 300,
          max: Math.min(560, document.querySelector(".workspace").clientWidth - 320),
          initial: 350,
        };
      const app = document.querySelector(".app");
      const max = Math.max(
        140,
        app.clientHeight -
          document.querySelector(".header").offsetHeight -
          document.querySelector(".workspace-toolbar").offsetHeight -
          140,
      );
      return { min: Math.min(220, max), max, initial: app.clientHeight * 0.38 };
    }, spec.dimension);
    assert.equal(await handle.getAttribute("role"), "separator");
    assert.equal(
      await handle.getAttribute("aria-orientation"),
      spec.axis === "x" ? "vertical" : "horizontal",
    );
    await handle.focus();
    const before = await size();
    await page.keyboard.press(spec.grow);
    assert.ok(Math.abs((await size()) - before - 24) <= 1, `${spec.pane} grows with keyboard`);
    await page.keyboard.press(spec.shrink);
    assert.ok(Math.abs((await size()) - before) <= 1, `${spec.pane} shrinks with keyboard`);
    for (const [key, expected] of [
      ["Home", limits.min],
      ["End", limits.max],
    ]) {
      await page.keyboard.press(key);
      await page.keyboard.press(key === "Home" ? spec.shrink : spec.grow);
      assert.ok(Math.abs((await size()) - expected) <= 1, `${spec.pane} respects ${key} bound`);
      await assertLayout(page);
      assert.equal(Number(await handle.getAttribute("aria-valuenow")), Math.round(expected));
    }
    assert.equal(Number(await handle.getAttribute("aria-valuemin")), Math.round(limits.min));
    assert.equal(Number(await handle.getAttribute("aria-valuemax")), Math.round(limits.max));
    await handle.dblclick();
    assert.ok(Math.abs((await size()) - limits.initial) <= 1, `${spec.pane} double click resets size`);
    const layoutBeforeDrag = await assertLayout(page);
    const startSize = await size();
    await handle.hover();
    const box = await handle.boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - (spec.axis === "x" ? 48 : 0), y - (spec.axis === "y" ? 48 : 0), { steps: 4 });
    await page.mouse.up();
    assert.ok(Math.abs((await size()) - startSize - 48) <= 1, `${spec.pane} resizes by pointer`);
    const layoutAfterDrag = await assertLayout(page);
    assert.ok(
      layoutAfterDrag.canvas[spec.dimension] < layoutBeforeDrag.canvas[spec.dimension],
      "canvas follows pane resize",
    );
    assert.equal(Number(await handle.getAttribute("aria-valuenow")), Math.round(await size()));
    const cssSize = await page
      .locator(".app")
      .evaluate(
        (app, property) => parseFloat(getComputedStyle(app).getPropertyValue(property)),
        spec.property,
      );
    assert.ok(Math.abs(cssSize - (await size())) <= 1, "resize updates the workspace CSS variable");
    await handle.dblclick();
  }
  await page.locator("#results-toggle").click();
  await assertLayout(page);
}

test("built app works without loading the model", { timeout: 120_000 }, async (t) => {
  await access(new URL("../dist/index.html", import.meta.url));
  const assets = await readdir(new URL("../dist/assets/", import.meta.url));
  const runtimeAssets = [];
  for (const asset of assets.filter((name) => name.endsWith(".js"))) {
    const source = await readFile(new URL(`../dist/assets/${asset}`, import.meta.url), "utf8");
    if (source.includes("The river begins as snowmelt")) runtimeAssets.push(`/assets/${asset}`);
  }
  assert.ok(runtimeAssets.length, "the build contains a separately loadable model runtime");

  let server;
  let browser;
  try {
    server = await preview({ root, preview: { host: "127.0.0.1", port: 0 } });
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH || undefined,
    });

    for (const [name, options] of [
      ["desktop", { viewport: { width: 1440, height: 1000 } }],
      [
        "mobile",
        {
          viewport: { width: 390, height: 844 },
          isMobile: true,
          hasTouch: true,
        },
      ],
    ]) {
      await t.test(name, { timeout: 55_000 }, async () => {
        const context = await browser.newContext(options);
        const page = await context.newPage();
        page.setDefaultTimeout(8_000);
        const errors = [];
        const requests = [];
        page.on("pageerror", (error) => errors.push(error.message));
        page.on("request", (request) => requests.push(request.url()));
        page.on("response", (response) => {
          if (response.url().startsWith(`${origin}/`) && response.status() >= 400) {
            errors.push(`${response.status()} ${response.url()}`);
          }
        });
        page.on("requestfailed", (request) => {
          if (request.url().startsWith(`${origin}/`))
            errors.push(`${request.failure()?.errorText} ${request.url()}`);
        });
        try {
          await page.goto(origin, { waitUntil: "load" });
          await page.waitForFunction(
            () => window.neuronStudio && document.querySelector("#model-state").classList.contains("idle"),
          );
          assert.equal(await page.title(), "Neuron Studio");
          assert.equal(await page.locator("#load-model").innerText(), "Load model");
          assert.equal(await page.locator("#load-progress").isVisible(), false);
          assert.deepEqual((await recipe(page)).intervention.neurons, []);
          assert.equal(await page.locator("#scene").isVisible(), true);
          assert.notEqual(await page.locator("#data-status").textContent(), "Graph unavailable");
          await page.locator(".spatial-layer-label:not([hidden])").first().waitFor({ state: "visible" });
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
          await checkWorkspaceToggles(page, name === "desktop");
          if (name === "desktop") await checkPaneResize(page);

          await page.locator("#samples-button").click();
          const cookie = page.getByRole("switch", { name: /Cookie/ });
          await cookie.click();
          const sample = {
            layer: 24,
            neuron: 3102,
            dose: 0.8,
            mode: "add",
            enabled: true,
          };
          assert.deepEqual((await recipe(page)).intervention.neurons, [sample]);
          assert.equal(await cookie.getAttribute("aria-checked"), "true");
          await cookie.click();
          assert.deepEqual((await recipe(page)).intervention.neurons, []);
          await cookie.click();
          await page.locator("#samples-button").click();

          await openSteering(page);
          const row = page.locator('[data-key="24:3102"]');
          await row.locator(".dose-value").fill("1.25");
          await row.locator(".dose-value").press("Tab");
          assert.equal((await recipe(page)).intervention.neurons[0].dose, 1.25);
          await row.locator('[data-action="toggle"]').click();
          assert.equal((await recipe(page)).intervention.neurons[0].enabled, false);
          assert.equal(await row.locator('[data-action="toggle"]').getAttribute("aria-checked"), "false");
          await row.locator('[data-action="remove"]').click();
          assert.deepEqual((await recipe(page)).intervention.neurons, []);
          await recipeAction(page, "undo");
          assert.deepEqual((await recipe(page)).intervention.neurons, [
            { ...sample, dose: 1.25, enabled: false },
          ]);

          await page.locator("#add-neuron").click();
          assert.equal(await page.locator("#search-dialog").isVisible(), true);
          await page.locator("#jump-layer").fill("2");
          await page.locator("#jump-neuron").fill("123");
          await page.locator("#jump-neuron").press("Enter");
          assert.equal(await page.locator("#search-dialog").isVisible(), false);
          assert.equal(await page.locator("#selected-layer").textContent(), "L2");
          assert.equal(await page.locator("#selected-neuron").textContent(), "N123");
          const added = page.locator('[data-key="2:123"]');
          assert.equal((await recipe(page)).intervention.neurons[1].dose, 0.5);
          await added.locator('[data-action="mode"]').click();
          assert.equal((await recipe(page)).intervention.neurons[1].mode, "mul");
          assert.equal((await recipe(page)).intervention.neurons[1].dose, 1);
          await added.locator('[data-action="mode"]').click();
          await page.locator("#strength-value").fill("-0.75");
          await page.locator("#strength-value").press("Enter");
          assert.equal((await recipe(page)).intervention.neurons[1].dose, -0.75);

          await page.locator("#collapse-panel").click();
          await page.locator("#scene").focus();
          await page.keyboard.press("ArrowRight");
          assert.equal(await page.locator("#selected-neuron").textContent(), "N124");
          await page.keyboard.press("ArrowLeft");
          assert.equal(await page.locator("#selected-neuron").textContent(), "N123");
          await page.locator("#detail-toggle").click();
          assert.equal(await page.locator("#detail-toggle").getAttribute("aria-pressed"), "true");
          await page.locator("#detail-toggle").click();
          assert.equal(await page.locator("#detail-toggle").getAttribute("aria-pressed"), "false");
          await openSteering(page);
          await page.locator("#neuron-next").click();
          assert.equal(await page.locator("#selected-neuron").textContent(), "N124");
          await page.locator("#layer-down").click();
          assert.equal(await page.locator("#layer-current").textContent(), "Layer 3");
          await page.locator("#weight-view").click();
          assert.match(await page.locator("#weight-detail").textContent(), /Load the model/);
          await page.locator("#activity-view").click();
          assert.equal(await page.locator("#activity-view").getAttribute("aria-pressed"), "true");
          assert.equal(await page.locator("#weight-view").getAttribute("aria-pressed"), "false");
          await page.locator("#activity-view").click();

          await recipeAction(page, "settings");
          await page.locator("#max-tokens").fill("128");
          await page.locator("#save-settings").click();
          await page.locator("#prompt").fill("Describe a quiet ocean.");
          await page.locator("#run").click();
          assert.equal(await page.locator("#toast").textContent(), "Load the model first.");
          const expected = await recipe(page);
          const persisted = await stored(page);
          await page.reload({ waitUntil: "load" });
          await page.waitForFunction(() => window.neuronStudio);
          assert.deepEqual(await recipe(page), expected);
          assert.deepEqual(await stored(page), persisted);
          assert.equal(await page.locator("#prompt").inputValue(), "Describe a quiet ocean.");
          assert.deepEqual(await page.evaluate(() => window.neuronStudio.getSettings()), {
            maxNewTokens: 128,
          });

          const [download] = await Promise.all([page.waitForEvent("download"), recipeAction(page, "export")]);
          assert.equal(download.suggestedFilename(), "neuron-studio-recipe.json");
          const exported = await readFile(await download.path());
          assert.deepEqual(JSON.parse(exported.toString()), expected);
          await recipeAction(page, "clear-recipe");
          assert.deepEqual((await recipe(page)).intervention.neurons, []);
          const [chooser] = await Promise.all([
            page.waitForEvent("filechooser"),
            recipeAction(page, "import"),
          ]);
          await chooser.setFiles({
            name: download.suggestedFilename(),
            mimeType: "application/json",
            buffer: exported,
          });
          await page.waitForFunction(
            (value) => JSON.stringify(window.neuronStudio.getRecipe()) === JSON.stringify(value),
            expected,
          );
          assert.equal(await page.locator("#toast").textContent(), "Recipe imported.");
          assert.equal(await page.locator("#model-state").getAttribute("class"), "model-state idle");
          assert.deepEqual(errors, [], "no page errors or failed local resources");
          assert.deepEqual(
            requests.filter((url) => /^https?:/.test(url) && new URL(url).origin !== origin),
            [],
            "no external downloads",
          );
          assert.deepEqual(
            requests.filter((url) => runtimeAssets.includes(new URL(url).pathname)),
            [],
            "model runtime stays unloaded",
          );
        } finally {
          await context.close();
        }
      });
    }
    await t.test("responsive workspace stays docked and accessible", { timeout: 45_000 }, async (t) => {
      for (const viewport of [
        { width: 1024, height: 768 },
        { width: 320, height: 640 },
        { width: 844, height: 390 },
      ]) {
        await t.test(`${viewport.width}x${viewport.height}`, async () => {
          const context = await browser.newContext({ viewport });
          const page = await context.newPage();
          page.setDefaultTimeout(8_000);
          try {
            await page.goto(origin);
            await page.waitForFunction(() => window.neuronStudio);
            const desktop = viewport.width > 900;
            await assertInspector(page, desktop);
            await assertLayout(page);
            if (desktop) await page.locator("#collapse-panel").click();
            await page.locator("#inspector-toggle").click();
            await assertInspector(page, true);
            await assertLayout(page);
            await page.locator("#neuron-next").click();
            assert.equal(await page.locator("#selected-neuron").textContent(), "N1");
            await page.locator("#results-toggle").click();
            await assertResults(page, true);
            await assertInspector(page, true);
            await assertLayout(page);
            const resize = page.locator("#results-resize");
            await resize.focus();
            for (const [key, bound] of [
              ["End", "aria-valuemax"],
              ["Home", "aria-valuemin"],
            ]) {
              await page.keyboard.press(key);
              const layout = await assertLayout(page);
              const expected = Number(await resize.getAttribute(bound));
              assert.ok(Math.abs(layout.results.height - expected) <= 1, `${key} reaches responsive bound`);
            }
            await page.locator("#results-toggle").click();
            await page.locator("#collapse-panel").click();
            await assertInspector(page, false);
            await assertLayout(page);
            await page.locator("#scene").focus();
            await page.keyboard.press("ArrowRight");
            assert.equal(await page.locator("#selected-neuron").textContent(), "N2");
            await page.locator("#prompt").fill("A compact workspace prompt.");
            await page.locator("#run").click();
            assert.equal(await page.locator("#toast").textContent(), "Load the model first.");
          } finally {
            await context.close();
          }
        });
      }
    });

    await t.test("vendored runtime imports without downloading a checkpoint", async () => {
      const page = await browser.newPage();
      const requests = [];
      page.on("request", (request) => requests.push(request.url()));
      try {
        await page.goto(origin);
        const api = await page.evaluate(async (asset) => {
          const { Qwen3_5ForCausalLM: Model } = await import(asset);
          return [
            Model.from_pretrained,
            Model.prototype.set_neuron_edits,
            Model.prototype.concept_vectors,
            Model.prototype.set_activation_observer,
          ].map((method) => typeof method);
        }, runtimeAssets[0]);
        assert.deepEqual(api, ["function", "function", "function", "function"]);
        assert.deepEqual(
          requests.filter((url) => /^https?:/.test(url) && new URL(url).origin !== origin),
          [],
        );
      } finally {
        await page.close();
      }
    });
  } finally {
    try {
      await browser?.close();
    } finally {
      if (server)
        await new Promise((resolve, reject) =>
          server.httpServer.close((error) => (error ? reject(error) : resolve())),
        );
    }
  }
});
