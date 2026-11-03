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
  if (!(await page.locator("#steering-panel").isVisible())) {
    await page.locator("#explore-menu-button").click();
    await page.locator("#expand-panel").click();
  }
}

async function recipeAction(page, action) {
  await openSteering(page);
  await page.locator("#recipe-menu-button").click();
  await page.locator(`#${action}`).click();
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
