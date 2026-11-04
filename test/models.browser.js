import assert from "node:assert/strict";
import { access, readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";
import { chromium } from "playwright";
import { preview } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const recipe = (page) => page.evaluate(() => window.neuronStudio.getRecipe());
const stored = (page, key) => page.evaluate((key) => localStorage.getItem(key), key);
const ready = (page) => page.waitForFunction(() => window.neuronStudio);

async function workspace(page) {
  if (!(await page.locator("#explore-menu").isVisible())) {
    await page.getByRole("button", { name: "Workspace options", exact: true }).click();
  }
}

async function switchModel(page, key) {
  const previousDocument = await page.evaluate(() => performance.timeOrigin);
  await workspace(page);
  await Promise.all([
    page.waitForURL((url) => url.searchParams.get("model") === key, { waitUntil: "load" }),
    page.locator("#model-select").selectOption(key),
  ]);
  await ready(page);
  assert.notEqual(
    await page.evaluate(() => performance.timeOrigin),
    previousDocument,
    "switching reloads the document",
  );
  assert.equal(await page.locator("#model-select").inputValue(), key);
  assert.equal(await page.locator("#model-state").getAttribute("class"), "model-state idle");
  assert.equal(await page.locator("#load-model").innerText(), "Load model");
}

async function addNeuron(page, layer, neuron) {
  await page.locator("#add-neuron").click();
  await page.locator("#jump-layer").fill(String(layer));
  await page.locator("#jump-neuron").fill(String(neuron));
  await page.locator("#jump-neuron").press("Enter");
  assert.equal(await page.locator("#search-dialog").isVisible(), false);
  assert.equal(await page.locator("#selected-layer").textContent(), `L${layer}`);
  assert.equal(await page.locator("#selected-neuron").textContent(), `N${neuron}`);
}

async function recipeAction(page, action) {
  await page.locator("#recipe-menu-button").click();
  await page.locator(`#${action}`).click();
}

async function importRecipe(page, value) {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), recipeAction(page, "import")]);
  await chooser.setFiles({
    name: "recipe.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(value)),
  });
  await page.waitForFunction(() => document.querySelector("#recipe-file").value === "");
}

function observe(page, origin, runtimeAssets) {
  const errors = [];
  const requests = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => requests.push(request.url()));
  page.on("requestfailed", (request) => errors.push(`${request.failure()?.errorText} ${request.url()}`));
  page.on("response", (response) => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
  });
  return () => {
    assert.deepEqual(errors, [], "no page errors or failed resources");
    assert.deepEqual(
      requests.filter((url) => /^https?:/.test(url) && new URL(url).origin !== origin),
      [],
      "no external downloads or checkpoints",
    );
    assert.deepEqual(
      requests.filter((url) => runtimeAssets.includes(new URL(url).pathname)),
      [],
      "the model runtime remains unloaded",
    );
  };
}

test("model selection isolates recipes and keeps loading manual", { timeout: 60_000 }, async (t) => {
  await access(new URL("../dist/index.html", import.meta.url));
  const assets = await readdir(new URL("../dist/assets/", import.meta.url));
  const runtimeAssets = [];
  for (const asset of assets.filter((name) => name.endsWith(".js"))) {
    const source = await readFile(new URL(`../dist/assets/${asset}`, import.meta.url), "utf8");
    if (source.includes("The river begins as snowmelt")) runtimeAssets.push(`/assets/${asset}`);
  }
  assert.ok(runtimeAssets.length, "the built runtime is available as a separate chunk");
  let server;
  let browser;
  try {
    server = await preview({
      root,
      preview: { host: "127.0.0.1", port: 0, allowedHosts: ["neuron.test"] },
    });
    const port = server.httpServer.address().port;
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH || undefined,
      args: ["--host-resolver-rules=MAP neuron.test 127.0.0.1", "--no-proxy-server"],
    });
    await t.test("switching models preserves separate recipes and model-specific geometry", async () => {
      const origin = `http://127.0.0.1:${port}`;
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
      const page = await context.newPage();
      page.setDefaultTimeout(8_000);
      const assertUnloaded = observe(page, origin, runtimeAssets);
      try {
        await page.goto(`${origin}/?keep=1#workspace`);
        await ready(page);
        assert.equal(await page.locator("#model-select").inputValue(), "4b");
        assert.equal((await recipe(page)).modelId, "Qwen/Qwen3.5-4B");
        assert.equal(await page.locator("#layer-count").textContent(), "32");
        await addNeuron(page, 31, 9215);
        await page.locator("#prompt").fill("Keep this 4B prompt.");
        const largeRecipe = await recipe(page);
        const largeStorage = await stored(page, "neuron-studio-v1");
        assert.ok(largeStorage);
        assertUnloaded();

        await switchModel(page, "0.8b");
        assert.equal(new URL(page.url()).searchParams.get("keep"), "1");
        assert.equal(new URL(page.url()).hash, "#workspace");
        assert.equal((await recipe(page)).modelId, "Qwen/Qwen3.5-0.8B");
        assert.deepEqual((await recipe(page)).intervention.neurons, []);
        assert.equal(await stored(page, "neuron-studio-v1"), largeStorage);
        assert.equal(await page.locator("#layer-count").textContent(), "24");
        assert.equal(await page.locator("#layer-list [data-layer]").count(), 24);
        assert.equal(await page.locator("#jump-layer").getAttribute("max"), "23");
        assert.equal(await page.locator("#jump-neuron").getAttribute("max"), "3583");
        assert.equal(await page.locator("#max-tokens").getAttribute("max"), "2048");
        assert.equal(await page.locator("#coordinate-limits").textContent(), "Layers 0–23 · Neurons 0–3,583");
        assert.match(await page.locator("#grid-order").textContent(), /64 per row/);
        assert.equal(await page.locator("#data-status").textContent(), "Index order · 64 × 56");
        await workspace(page);
        assert.equal(await page.locator("#samples-button").isDisabled(), true);
        await page.locator("#about").click();
        assert.match(await page.locator("#info-content").textContent(), /Qwen3\.5-0\.8B/);
        assert.match(await page.locator("#info-content").textContent(), /64 × 56/);
        assert.match(await page.locator("#info-content").textContent(), /559 MB/);
        await page.keyboard.press("Escape");

        await addNeuron(page, 23, 3583);
        await page.locator("#scene").focus();
        for (const [key, expected] of [
          ["ArrowRight", 3583],
          ["ArrowDown", 3583],
          ["ArrowLeft", 3582],
          ["ArrowDown", 3582],
          ["ArrowUp", 3518],
          ["ArrowRight", 3519],
          ["ArrowRight", 3519],
          ["ArrowDown", 3583],
        ]) {
          await page.keyboard.press(key);
          assert.equal(await page.locator("#selected-neuron").textContent(), `N${expected}`, key);
          assert.equal(await page.locator("#selected-layer").textContent(), "L23");
        }
        const smallRecipe = await recipe(page);
        smallRecipe.intervention.concepts = [
          {
            word: "ocean",
            gains: Array(23).fill(0).concat(0.5),
            amplitude: 1,
            unit: "measured",
            locked: false,
            cumulative: false,
            enabled: true,
          },
        ];
        await importRecipe(page, smallRecipe);
        assert.equal(await page.locator("#toast").textContent(), "Recipe imported.");
        assert.deepEqual(await recipe(page), smallRecipe);
        assert.match(await page.locator(".concept-summary").textContent(), /1 active layer/);
        const [download] = await Promise.all([page.waitForEvent("download"), recipeAction(page, "export")]);
        const exported = await readFile(await download.path(), "utf8");
        assert.deepEqual(JSON.parse(exported), smallRecipe);
        const smallStorage = await stored(page, "neuron-studio-v1:0.8b");
        assert.ok(smallStorage);
        await importRecipe(page, largeRecipe);
        assert.match(await page.locator("#toast").textContent(), /recipe for Qwen3\.5-0\.8B/);
        assert.deepEqual(await recipe(page), smallRecipe, "incompatible import leaves the recipe untouched");
        assert.equal(await stored(page, "neuron-studio-v1:0.8b"), smallStorage);
        assert.equal(await stored(page, "neuron-studio-v1"), largeStorage);
        assertUnloaded();

        await switchModel(page, "4b");
        assert.deepEqual(await recipe(page), largeRecipe);
        assert.equal(await page.locator("#prompt").inputValue(), "Keep this 4B prompt.");
        assert.equal(await stored(page, "neuron-studio-v1"), largeStorage);
        assert.equal(await page.locator("#samples-button").isDisabled(), false);
        assert.equal(await page.locator("#selected-layer").textContent(), "L31");
        assert.equal(await page.locator("#selected-neuron").textContent(), "N9215");
        await switchModel(page, "0.8b");
        assert.deepEqual(await recipe(page), smallRecipe);
        assert.equal(await stored(page, "neuron-studio-v1:0.8b"), smallStorage);
        assertUnloaded();
      } finally {
        await context.close();
      }
    });

    await t.test("insecure HTTP explains localhost before fetching the runtime", async () => {
      const origin = `http://neuron.test:${port}`;
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
      const page = await context.newPage();
      page.setDefaultTimeout(8_000);
      const assertUnloaded = observe(page, origin, runtimeAssets);
      try {
        await page.goto(`${origin}/?model=0.8b`);
        await ready(page);
        assert.equal(await page.evaluate(() => isSecureContext), false);
        assertUnloaded();
        await page.locator("#load-model").click();
        await page.waitForFunction(() =>
          document.querySelector("#load-status").textContent.includes("HTTPS or localhost"),
        );
        assert.equal(await page.locator("#model-state").getAttribute("class"), "model-state idle");
        const message = await page.locator("#load-status").textContent();
        assert.match(message, /HTTPS or localhost/);
        assert.match(message, /http:\/\/localhost:5173\/\?model=0\.8b/);
        assert.match(message, /ADB tunnel/);
        assert.equal(await page.locator("#load-progress").isVisible(), false);
        assert.equal(await page.locator("#load-model").innerText(), "Load model");
        assertUnloaded();
      } finally {
        await context.close();
      }
    });
  } finally {
    try {
      await browser?.close();
    } finally {
      if (server) {
        await promisify(server.httpServer.close.bind(server.httpServer))();
      }
    }
  }
});
