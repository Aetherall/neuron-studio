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

async function openDetails(page) {
  if (!(await page.locator("#explore-panel").isVisible())) {
    await page.locator("#explore-toggle").click();
  }
}

async function workspaceAction(page, action) {
  if (!(await page.locator("#explore-menu").isVisible())) {
    await page.getByRole("button", { name: "Workspace options", exact: true }).click();
  }
  await page.locator(`#${action}`).click();
}

async function recipeAction(page, action) {
  await openSteering(page);
  await page.locator("#recipe-menu-button").click();
  const bounds = await page.locator("#recipe-menu").evaluate((menu) => {
    const popup = menu.getBoundingClientRect();
    const workspace = document.querySelector(".workspace").getBoundingClientRect();
    return {
      top: popup.top,
      bottom: popup.bottom,
      workspaceTop: workspace.top,
      workspaceBottom: workspace.bottom,
    };
  });
  assert.ok(
    bounds.top >= bounds.workspaceTop - 1 && bounds.bottom <= bounds.workspaceBottom + 1,
    "recipe menu remains inside the workspace, including with an empty recipe",
  );
  await page.locator(`#${action}`).click();
}

async function assertInspector(page, open) {
  assert.equal(await page.locator("#inspector").isVisible(), open);
  assert.equal(await page.locator("#steering-panel").isVisible(), open);
  assert.equal(await page.locator("#inspector-toggle").getAttribute("aria-expanded"), String(open));
  assert.equal(await page.locator("#expand-panel").getAttribute("aria-expanded"), String(open));
  assert.equal(await page.locator("body").evaluate((body) => body.classList.contains("panel-open")), open);
}

async function assertDetails(page, open) {
  assert.equal(await page.locator("#explore-panel").isVisible(), open);
  assert.equal(await page.locator("#explore-toggle").getAttribute("aria-expanded"), String(open));
  assert.equal(await page.locator("body").evaluate((body) => body.classList.contains("explore-open")), open);
}

async function assertResults(page, open) {
  assert.equal(await page.locator("#comparison").isVisible(), open);
  assert.equal(await page.locator("#results-resize").isVisible(), open);
  assert.equal(await page.locator("#results-toggle").getAttribute("aria-expanded"), String(open));
  assert.equal(await page.locator("body").evaluate((body) => body.classList.contains("results-open")), open);
}

async function assertLayout(page) {
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  assert.equal(
    await page.locator("#scene").isVisible(),
    true,
    "graph remains mounted and visible with either pane open",
  );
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
  const layout = await page.evaluate(() => {
    const rect = (selector) => {
      const { x, y, width, height, right, bottom } = document.querySelector(selector).getBoundingClientRect();
      return { x, y, width, height, right, bottom };
    };
    const workspace = document.querySelector(".workspace");
    const contentRect = (selector) => {
      const box = rect(selector);
      return { ...box, y: box.y + workspace.scrollTop, bottom: box.bottom + workspace.scrollTop };
    };
    return {
      width: innerWidth,
      height: innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      workspaceScrollWidth: workspace.scrollWidth,
      workspaceScrollHeight: workspace.scrollHeight,
      workspaceOverflow: getComputedStyle(workspace).overflowY,
      header: rect(".header"),
      toolbarCount: document.querySelectorAll(".workspace-toolbar").length,
      headerActions: [...document.querySelectorAll(".header-actions > button")].map((button) => button.id),
      topControls: ["#load-model", "#explore-toggle", "#inspector-toggle", "#explore-menu-button"].map(rect),
      inspectionToolsInDetails: [
        "word-view",
        "neuron-card-view",
        "activity-view",
        "impact-view",
        "weight-view",
      ].every((id) =>
        document.querySelector(`#${id}`).closest("#explore-panel .explore-scroll .utility-dock"),
      ),
      layerControlsInGraph: ["layer-stack-control", "layer-up", "layer-down"].every((id) =>
        document.querySelector(`#${id}`).closest(".graph-pane"),
      ),
      layerArrowsInPicker: ["layer-up", "layer-down"].every((id) =>
        document.querySelector(`#${id}`).closest("#layer-picker"),
      ),
      workspace: rect(".workspace"),
      graphPane: contentRect(".graph-pane"),
      selection: contentRect(".selection-controls"),
      graph: contentRect("#graph-stage"),
      canvas: contentRect("#scene"),
      details: contentRect("#explore-panel"),
      inspector: contentRect("#inspector"),
      results: rect("#results-pane"),
      panelOpen: !document.querySelector("#inspector").hidden,
      detailsOpen: !document.querySelector("#explore-panel").hidden,
      selectionInGraph: document.querySelector(".selection-controls").parentElement.matches(".graph-pane"),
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
  assert.ok(
    layout.workspaceScrollWidth <= layout.workspace.width + 1,
    "workspace has no horizontal overflow",
  );
  assert.equal(layout.toolbarCount, 0, "there is no second global toolbar");
  assert.deepEqual(layout.headerActions, ["explore-toggle", "inspector-toggle", "explore-menu-button"]);
  assert.equal(layout.inspectionToolsInDetails, true, "inspection tools live inside Details");
  assert.equal(layout.layerControlsInGraph, true, "layer controls belong to the graph");
  assert.equal(layout.layerArrowsInPicker, true, "layer arrows are inside the picker");
  assert.ok(layout.header.height <= 64, "global header stays a single compact row");
  for (const [index, control] of layout.topControls.entries()) {
    within(control, layout.header, "header control");
    assert.ok(control.x >= 0 && control.right <= layout.width, "all top-level actions fit the viewport");
    if (index) {
      const previous = layout.topControls[index - 1];
      assert.ok(previous.right <= control.x + 1, "header actions do not overlap");
      assert.ok(
        Math.abs(previous.y + previous.height / 2 - control.y - control.height / 2) <= 1,
        "header actions share one row",
      );
    }
  }
  assert.ok(layout.header.bottom <= layout.workspace.y + 1, "header stays above workspace");
  assert.ok(layout.workspace.height >= 130, "workspace remains usable with results open");
  assert.ok(layout.workspace.bottom <= layout.results.y + 1, "results do not cover the workspace");
  assert.ok(layout.results.bottom <= layout.height + 1, "results stay in the viewport");
  assert.equal(layout.selectionInGraph, true, "selection controls belong to the graph, not either sidebar");
  assert.ok(layout.selection.height <= 110, "selection strip stays compact");
  within(layout.selection, layout.graphPane, "selection controls");
  within(layout.canvas, layout.graph, "canvas");
  within(layout.graph, layout.graphPane, "graph");
  assert.ok(layout.selection.bottom <= layout.graph.y + 1, "selection controls stay above the graph");
  if (layout.width <= 900) {
    assert.match(layout.workspaceOverflow, /auto|scroll/, "compact workspace is scrollable");
    const content = { ...layout.workspace, bottom: layout.workspace.y + layout.workspaceScrollHeight };
    within(layout.graphPane, content, "compact graph pane");
    let previous = layout.graphPane;
    for (const [open, pane, name] of [
      [layout.detailsOpen, layout.details, "details"],
      [layout.panelOpen, layout.inspector, "steering"],
    ]) {
      if (!open) continue;
      within(pane, content, name);
      assert.ok(previous.bottom <= pane.y + 1, `${name} follows preceding content without overlap`);
      assert.ok(Math.abs(pane.width - layout.workspace.width) <= 1, `${name} fills compact workspace width`);
      previous = pane;
    }
  } else {
    within(layout.graphPane, layout.workspace, "graph pane");
    assert.ok(layout.graphPane.width >= 279, "desktop graph remains at least 280px wide");
    if (layout.detailsOpen) {
      within(layout.details, layout.workspace, "details");
      assert.ok(layout.details.right <= layout.graphPane.x, "details never overlays graph");
      assert.ok(layout.details.width >= 260, "details retains its minimum width");
    }
    if (layout.panelOpen) {
      within(layout.inspector, layout.workspace, "steering");
      assert.ok(layout.graphPane.right <= layout.inspector.x, "steering never overlays graph");
      assert.ok(layout.inspector.width >= 300, "steering retains its minimum width");
    }
  }
  return layout;
}

async function checkWorkspaceMenu(page) {
  const state = await recipe(page);
  const assertPanes = async () => {
    await assertDetails(page, true);
    await assertInspector(page, true);
    await assertResults(page, true);
    assert.deepEqual(await recipe(page), state, "workspace options preserve the recipe");
  };
  const assertPopup = async (selector) => {
    const bounds = await page.locator(selector).evaluate((popup) => {
      const { x, y, right, bottom } = popup.getBoundingClientRect();
      return {
        x,
        y,
        right,
        bottom,
        width: innerWidth,
        height: innerHeight,
        scrollWidth: popup.scrollWidth,
        clientWidth: popup.clientWidth,
      };
    });
    assert.ok(
      bounds.x >= 0 && bounds.y >= 0 && bounds.right <= bounds.width && bounds.bottom <= bounds.height,
      `${selector} fits the viewport`,
    );
    assert.ok(bounds.scrollWidth <= bounds.clientWidth, `${selector} has no horizontal overflow`);
  };
  const trigger = page.getByRole("button", { name: "Workspace options", exact: true });
  await trigger.focus();
  await page.keyboard.press("Enter");
  assert.equal(await trigger.getAttribute("aria-expanded"), "true");
  assert.equal(
    await page.locator("#samples-button").evaluate((button) => button === document.activeElement),
    true,
  );
  await assertPopup("#explore-menu");
  for (const id of ["samples-button", "reset-recipe", "toolbar-settings", "find-neuron", "sound-toggle"]) {
    assert.equal(await page.locator(`#explore-menu #${id}`).count(), 1);
  }
  for (const id of ["camera-details", "runtime-details"]) {
    const details = page.locator(`#${id}`);
    assert.equal(await details.getAttribute("open"), null, `${id} starts collapsed`);
    await details.locator("summary").click();
    assert.notEqual(await details.getAttribute("open"), null);
    if (id === "camera-details") {
      const layer = await page.locator("#layer-select").inputValue();
      const next = String((Number(layer) + 1) % 32);
      await page.locator("#layer-select").selectOption(next);
      assert.equal(await page.locator("#selected-layer").textContent(), `L${next}`);
      assert.equal(await page.locator("#layer-current").textContent(), `Layer ${next}`);
      if (!(await page.locator("#explore-menu").isVisible())) await trigger.click();
      await page.locator("#layer-select").selectOption(layer);
      if (!(await page.locator("#explore-menu").isVisible())) await trigger.click();
    } else {
      assert.equal(await page.locator("#runtime-status").isVisible(), true);
      assert.equal(await page.locator("#data-status").isVisible(), true);
    }
    await details.locator("summary").click();
    assert.equal(await details.getAttribute("open"), null);
  }
  assert.equal(await page.locator("#reset-recipe").getAttribute("aria-label"), "Reset steering");
  assert.equal(await page.locator("#reset-recipe").innerText(), "Clear steering");
  for (const id of ["samples-button", "find-neuron", "expand-panel", "reset-recipe"]) {
    assert.equal(
      await page
        .locator(`#${id}`)
        .evaluate((button) => button.closest(".workspace-menu-group").getAttribute("aria-labelledby")),
      "menu-workspace",
    );
  }
  for (const id of ["toolbar-settings", "sound-toggle", "about"]) {
    assert.equal(
      await page
        .locator(`#${id}`)
        .evaluate((button) => button.closest(".workspace-menu-group").getAttribute("aria-labelledby")),
      "menu-preferences",
    );
  }
  assert.equal(await page.locator("#zoom-in").isVisible(), false);
  assert.equal(await page.locator("#runtime-status").isVisible(), false);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#explore-menu").isVisible(), false);
  assert.equal(await trigger.getAttribute("aria-expanded"), "false");
  assert.equal(await trigger.evaluate((button) => button === document.activeElement), true);
  await assertPanes();
  await workspaceAction(page, "samples-button");
  assert.equal(await page.locator("#explore-menu").isVisible(), false);
  assert.equal(await page.locator("#samples-button").getAttribute("aria-expanded"), "true");
  assert.equal(
    await page
      .locator("#sample-list button")
      .first()
      .evaluate((button) => button === document.activeElement),
    true,
  );
  await assertPopup("#samples-panel");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#samples-panel").isVisible(), false);
  assert.equal(await page.locator("#samples-button").getAttribute("aria-expanded"), "false");
  assert.equal(await trigger.evaluate((button) => button === document.activeElement), true);
  await assertPanes();
  await workspaceAction(page, "samples-button");
  await trigger.click();
  assert.equal(await page.locator("#samples-panel").isVisible(), false);
  assert.equal(await page.locator("#explore-menu").isVisible(), true);
  const sound = page.locator("#sound-toggle");
  const enabled = (await sound.getAttribute("aria-pressed")) === "true";
  for (const next of [!enabled, enabled]) {
    await sound.click();
    assert.equal(await sound.getAttribute("aria-pressed"), String(next));
    assert.equal((await sound.innerText()).trim(), next ? "Sound on" : "Sound off");
    assert.equal(await sound.getAttribute("aria-label"), next ? "Mute sound" : "Enable sound");
  }
  await workspaceAction(page, "find-neuron");
  assert.equal(await page.locator("#explore-menu").isVisible(), false);
  assert.equal(await page.locator("#search-dialog").isVisible(), true);
  assert.equal(await page.locator("#search-title").textContent(), "Find a neuron");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#search-dialog").isVisible(), false);
  await assertPanes();
  await page.locator("#coordinate-search").click();
  assert.equal(await page.locator("#search-dialog").isVisible(), true);
  await page.keyboard.press("Escape");
  await assertPanes();
}

async function checkWorkspaceToggles(page, desktop) {
  await assertInspector(page, desktop);
  await assertDetails(page, false);
  await assertResults(page, false);
  const initial = await assertLayout(page);
  if (desktop) await page.locator("#collapse-panel").click();
  await assertInspector(page, false);
  const expanded = await assertLayout(page);
  if (desktop) assert.ok(expanded.canvas.width > initial.canvas.width, "hiding steering expands canvas");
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
  await page.locator("#explore-toggle").focus();
  await page.keyboard.press("Enter");
  await assertDetails(page, true);
  assert.equal(
    await page.locator("#word-view").getAttribute("aria-pressed"),
    "true",
    "Details defaults to Search",
  );
  await page.locator("#word-view").click();
  await assertDetails(page, true);
  assert.equal(await page.locator("#word-panel").isVisible(), false);
  for (const [button, panel] of [
    ["#word-view", "#word-panel"],
    ["#neuron-card-view", "#neuron-card"],
    ["#activity-view", "#weight-info"],
    ["#impact-view", "#weight-info"],
    ["#weight-view", "#weight-info"],
  ]) {
    await page.locator(button).click();
    await assertDetails(page, true);
    await assertInspector(page, false);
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
    await page.locator("#collapse-explore").click();
    await assertDetails(page, false);
    assert.equal(
      await page.locator(button).getAttribute("aria-pressed"),
      "true",
      "collapsing Details preserves active mode",
    );
    assert.equal(
      await page.locator("#explore-toggle").evaluate((button) => button === document.activeElement),
      true,
    );
    await openDetails(page);
    assert.equal(await page.locator(panel).isVisible(), true, "reopening Details preserves the active mode");
    await page.locator(button).click();
    await assertDetails(page, true);
    assert.equal(await page.locator(button).getAttribute("aria-pressed"), "false");
    assert.equal(await page.locator(panel).isVisible(), false);
  }
  await page.locator("#collapse-explore").click();
  const outputs = page.locator("#baseline-output, #steered-output");
  const contents = await outputs.allTextContents();
  const outputNodes = await outputs.elementHandles();
  await page.locator("#results-toggle").focus();
  await page.keyboard.press("Enter");
  await assertResults(page, true);
  const withResults = await assertLayout(page);
  if (desktop) assert.ok(withResults.canvas.height < expanded.canvas.height, "results reduce canvas height");
  const selected = await page.locator("#selected-neuron").textContent();
  await page.locator("#scene").focus();
  await page.keyboard.press("ArrowRight");
  assert.notEqual(await page.locator("#selected-neuron").textContent(), selected);
  await page.keyboard.press("ArrowLeft");
  assert.equal(await page.locator("#selected-neuron").textContent(), selected);
  await checkSimultaneousPanes(page);
  await checkWorkspaceMenu(page);
  await page.locator("#results-toggle").click();
  await assertResults(page, false);
  await assertInspector(page, true);
  await assertDetails(page, true);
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
  for (const button of ["#word-view", "#neuron-card-view", "#activity-view"])
    await page.locator(button).click();
  await assertDetails(page, true);
  await page.locator("#collapse-explore").click();
  await assertDetails(page, false);
  if (!desktop) await page.locator("#collapse-panel").click();
  await assertLayout(page);
}

async function checkSimultaneousPanes(page) {
  await openDetails(page);
  if ((await page.locator("#word-view").getAttribute("aria-pressed")) !== "true") {
    await page.locator("#word-view").click();
  }
  await page.locator("#word-input").fill("ocean");
  await page.locator("#neuron-card-view").click();
  await page.locator("#activity-view").click();
  await openSteering(page);
  const nodes = await page
    .locator("#word-panel, #neuron-card, #weight-info, #steering-panel, .selection-controls")
    .elementHandles();
  const state = await recipe(page);
  const assertContents = async () => {
    await assertDetails(page, true);
    await assertInspector(page, true);
    for (const panel of ["#word-panel", "#neuron-card", "#weight-info"]) {
      assert.equal(await page.locator(panel).isVisible(), true, `${panel} coexists with steering`);
    }
    assert.equal(await page.locator("#word-input").inputValue(), "ocean");
    assert.deepEqual(await recipe(page), state, "pane visibility does not change recipe");
    await assertLayout(page);
  };
  await assertContents();
  await page.locator("#collapse-explore").click();
  await assertInspector(page, true);
  await page.locator("#explore-toggle").click();
  await assertContents();
  await page.locator("#collapse-panel").click();
  await assertDetails(page, true);
  await openSteering(page);
  await assertContents();
  await page.locator("#prompt").focus();
  await assertInspector(page, true);
  await assertDetails(page, true);
  for (const node of nodes) {
    assert.equal(await node.evaluate((element) => element.isConnected), true, "pane contents stay mounted");
    await node.dispose();
  }
}

async function checkPaneResize(page) {
  await page.locator("#explore-toggle").click();
  await page.locator("#results-toggle").click();
  for (const spec of [
    {
      handle: "#explore-resize",
      pane: "#explore-panel",
      dimension: "width",
      axis: "x",
      grow: "ArrowRight",
      shrink: "ArrowLeft",
      direction: 1,
      minimum: 260,
      initial: 320,
      other: "#inspector",
      property: "--explore-width",
    },
    {
      handle: "#inspector-resize",
      pane: "#inspector",
      dimension: "width",
      axis: "x",
      grow: "ArrowLeft",
      shrink: "ArrowRight",
      direction: -1,
      minimum: 300,
      initial: 400,
      other: "#explore-panel",
      property: "--inspector-width",
    },
    {
      handle: "#results-resize",
      pane: "#results-pane",
      dimension: "height",
      axis: "y",
      grow: "ArrowUp",
      shrink: "ArrowDown",
      direction: -1,
      property: "--results-height",
    },
  ]) {
    const handle = page.locator(spec.handle);
    const size = async () => (await page.locator(spec.pane).boundingBox())[spec.dimension];
    const limits = await page.evaluate((spec) => {
      if (spec.dimension === "width")
        return {
          min: spec.minimum,
          max: Math.min(
            560,
            document.querySelector(".workspace").clientWidth -
              292 -
              document.querySelector(spec.other).offsetWidth,
          ),
          initial: spec.initial,
        };
      const app = document.querySelector(".app");
      const max = Math.max(
        140,
        app.clientHeight -
          document.querySelector(".header").offsetHeight -
          document.querySelector("#mobile-context").offsetHeight -
          140,
      );
      return { min: Math.min(220, max), max, initial: app.clientHeight * 0.38 };
    }, spec);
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
    await page.mouse.move(
      x + (spec.axis === "x" ? spec.direction * 48 : 0),
      y + (spec.axis === "y" ? spec.direction * 48 : 0),
      { steps: 4 },
    );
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
  await page.locator("#word-view").click();
  await assertDetails(page, true);
  await page.locator("#collapse-explore").click();
  await assertDetails(page, false);
  await assertLayout(page);
}

async function checkConceptDisclosures(page) {
  await openSteering(page);
  const first = page.locator('.concept-row[data-index="0"]');
  const second = page.locator('.concept-row[data-index="1"]');
  const disclosure = (row) => row.locator('[data-concept="disclosure"]');
  const assertExpanded = async (row, expanded) => {
    assert.equal(await disclosure(row).getAttribute("aria-expanded"), String(expanded));
    assert.equal(await row.locator(".concept-editor").isVisible(), expanded);
    assert.equal(await row.locator('[data-concept="lock"]').isVisible(), expanded);
    assert.equal(await row.locator(".concept-summary").isVisible(), true);
    assert.equal(
      await disclosure(row).getAttribute("aria-controls"),
      await row.locator(".concept-editor").getAttribute("id"),
    );
  };
  await assertExpanded(first, false);
  await assertExpanded(second, false);
  assert.equal(await first.locator(".concept-summary").textContent(), "Amplitude ×0.50 · 2 active layers");
  assert.equal(
    await second.locator(".concept-summary").textContent(),
    "Amplitude ×1.00 · 1 active layer · disabled",
  );
  const initial = await recipe(page);
  const persisted = await stored(page);
  assert.equal(await page.locator("#undo").isDisabled(), true);
  await disclosure(first).click();
  await assertExpanded(first, true);
  await assertExpanded(second, false);
  await disclosure(second).click();
  await assertExpanded(first, true);
  await assertExpanded(second, true);
  await disclosure(first).click();
  await assertExpanded(first, false);
  await assertExpanded(second, true);
  assert.deepEqual(await recipe(page), initial, "disclosures do not edit the recipe");
  assert.deepEqual(await stored(page), persisted, "disclosures do not persist recipe edits");
  assert.equal(await page.locator("#undo").isDisabled(), true, "disclosures do not create undo history");
  await disclosure(first).click();
  await first.locator('[data-concept="toggle"]').click();
  await assertExpanded(first, true);
  await assertExpanded(second, true);
  assert.equal(
    await first.locator('[data-concept="toggle"]').evaluate((button) => button === document.activeElement),
    true,
  );
  assert.match(await first.locator(".concept-summary").textContent(), /disabled$/);
  await page.locator("#strength-value").fill("-0.5");
  await page.locator("#strength-value").press("Enter");
  assert.equal((await recipe(page)).intervention.neurons[0].dose, -0.5);
  await assertExpanded(first, true);
  await assertExpanded(second, true);
  await first.locator('[data-concept="lock"]').click();
  assert.equal(await first.locator('[data-concept="lock"]').getAttribute("aria-pressed"), "true");
  assert.equal(
    await first.locator('[data-concept="lock"]').evaluate((button) => button === document.activeElement),
    true,
  );
  const eq = first.locator(".concept-eq");
  await eq.focus();
  await page.keyboard.press("0");
  assert.deepEqual((await recipe(page)).intervention.concepts[0].gains, Array(32).fill(0));
  await page.keyboard.press("ArrowUp");
  assert.deepEqual((await recipe(page)).intervention.concepts[0].gains, Array(32).fill(0.01));
  assert.equal(await eq.evaluate((canvas) => canvas === document.activeElement), true);
  await first.locator(".concept-amp-bar").focus();
  await page.keyboard.press("ArrowDown");
  assert.equal((await recipe(page)).intervention.concepts[0].amplitude, 0.455);
  await disclosure(first).click();
  await assertExpanded(first, false);
  assert.equal(
    await first.locator(".concept-summary").textContent(),
    "Amplitude ×0.46 · 32 active layers · disabled",
  );
  await first.locator('[data-concept="toggle"]').click();
  await assertExpanded(first, false);
  await assertExpanded(second, true);
  assert.equal(await first.locator(".concept-summary").textContent(), "Amplitude ×0.46 · 32 active layers");
  const edited = await recipe(page);
  const editedStorage = await stored(page);
  await disclosure(first).click();
  await disclosure(first).click();
  assert.deepEqual(await recipe(page), edited, "closing retains the edited gains and amplitude");
  assert.deepEqual(await stored(page), editedStorage);
  await recipeAction(page, "undo");
  assert.equal(
    (await recipe(page)).intervention.concepts[0].enabled,
    false,
    "undo skips disclosure-only changes",
  );
  await assertExpanded(first, false);
  await assertExpanded(second, true);
  await disclosure(second).click();
}

async function alignInspector(page) {
  await page.locator(".workspace").evaluate((workspace) => {
    workspace.scrollTop +=
      document.querySelector("#inspector").getBoundingClientRect().top -
      workspace.getBoundingClientRect().top;
  });
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
}

async function checkPopulatedInspector(page, mobile) {
  await page.locator("#neuron-next").click();
  assert.equal(await page.locator("#add-selected").isVisible(), true);
  await alignInspector(page);
  const bounds = async () =>
    page.evaluate(() => {
      const rect = (selector) => {
        const { x, y, right, bottom } = document.querySelector(selector).getBoundingClientRect();
        return { x, y, right, bottom };
      };
      const scroll = document.querySelector(".inspector-scroll");
      return {
        workspace: rect(".workspace"),
        inspector: rect("#inspector"),
        footer: rect("#inspector .panel-footer"),
        add: rect("#add-selected"),
        scrollHeight: scroll.scrollHeight,
        clientHeight: scroll.clientHeight,
        footerOutsideScroll: !scroll.contains(document.querySelector("#inspector .recipe-actions")),
      };
    });
  const before = await bounds();
  assert.equal(before.footerOutsideScroll, true);
  assert.ok(before.scrollHeight > before.clientHeight, "long recipe has an independent scrollbar");
  for (const control of [before.footer, before.add]) {
    for (const outer of [before.inspector, before.workspace]) {
      assert.ok(
        control.x >= outer.x - 1 &&
          control.right <= outer.right + 1 &&
          control.y >= outer.y - 1 &&
          control.bottom <= outer.bottom + 1,
        "recipe actions remain inside the aligned inspector and workspace",
      );
    }
  }
  await page.locator(".inspector-scroll").evaluate((scroll) => {
    scroll.scrollTop = scroll.scrollHeight;
  });
  const after = await bounds();
  assert.deepEqual(after.footer, before.footer, "scrolling recipe rows leaves the footer stationary");
  assert.deepEqual(after.add, before.add, "Add selected stays reachable while the recipe scrolls");
  const last = await page.locator('#steering-rows [data-key="23:1023"]').boundingBox();
  const scroll = await page.locator(".inspector-scroll").boundingBox();
  assert.ok(
    last.y >= scroll.y - 1 && last.y + last.height <= scroll.y + scroll.height + 1,
    "scrolling the recipe reveals its last neuron",
  );
  await page.locator("#recipe-menu-button").click();
  assert.equal(await page.locator("#recipe-menu").isVisible(), true);
  const menu = await page.locator("#recipe-menu").evaluate((element) => {
    const { top, bottom } = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return { top, bottom, position: style.position, maxHeight: style.maxHeight, overflow: style.overflowY };
  });
  assert.equal(menu.position, "absolute");
  assert.notEqual(menu.maxHeight, "none");
  assert.match(menu.overflow, /auto|scroll/);
  assert.ok(
    menu.top >= before.workspace.y - 1 && menu.bottom <= before.footer.y + 1,
    "recipe menu opens above the actions without leaving the workspace",
  );
  await page.locator("#recipe-menu-button").click();
  assert.equal(await page.locator("#mobile-context").isVisible(), mobile);
}

async function checkMobileContext(page, mobile) {
  await page.locator('#steering-rows [data-key="0:1000"] [data-action="toggle"]').click();
  await page.locator(".workspace").evaluate((workspace) => {
    workspace.scrollTop = 0;
  });
  await page.waitForFunction(() => document.querySelector("#mobile-context").hidden);
  await openDetails(page);
  await page.locator("#results-toggle").click();
  await openSteering(page);
  if (mobile) {
    await page.locator(".workspace").evaluate((workspace) => {
      workspace.scrollTop +=
        document.querySelector(".graph-pane").getBoundingClientRect().bottom -
        workspace.getBoundingClientRect().top -
        Math.min(120, workspace.clientHeight / 2) -
        30;
    });
    await page.waitForFunction(() => document.querySelector("#mobile-context").hidden);
  }
  await alignInspector(page);
  if (mobile) await page.locator("#mobile-context").waitFor({ state: "visible" });
  assert.equal(await page.locator("#mobile-context").isVisible(), mobile);
  assert.equal(await page.locator("#mobile-selection-summary").textContent(), "L0 N1000 · -0.50 · disabled");
  const state = await recipe(page);
  const persisted = await stored(page);
  const outputs = await page.locator("#baseline-output, #steered-output").allTextContents();
  if (mobile) {
    await page.locator("#back-to-graph").click();
    assert.equal(await page.locator("#mobile-context").isVisible(), false);
    assert.equal(
      await page.locator("#coordinate-search").evaluate((button) => button === document.activeElement),
      true,
    );
    assert.equal(await page.locator(".workspace").evaluate((workspace) => workspace.scrollTop), 0);
    await assertInspector(page, true);
    await assertDetails(page, true);
    await assertResults(page, true);
    assert.deepEqual(await recipe(page), state);
    assert.deepEqual(await stored(page), persisted);
    assert.deepEqual(await page.locator("#baseline-output, #steered-output").allTextContents(), outputs);
    await alignInspector(page);
    await page.locator("#mobile-context").waitFor({ state: "visible" });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.waitForFunction(() => document.querySelector("#mobile-context").hidden);
    await page.setViewportSize({ width: 390, height: 844 });
  }
  await page.locator("#results-toggle").click();
  await page.locator("#collapse-explore").click();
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

          await workspaceAction(page, "samples-button");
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
          await page.getByRole("button", { name: "Close samples", exact: true }).click();
          await workspaceAction(page, "reset-recipe");
          assert.deepEqual((await recipe(page)).intervention.neurons, []);
          assert.equal(await page.locator("#reset-recipe").isDisabled(), true);
          await page.locator("#samples-button").focus();
          await page.keyboard.press("Escape");
          await recipeAction(page, "undo");
          assert.deepEqual((await recipe(page)).intervention.neurons, [sample]);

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
          await page.locator("#layer-stack-button").click();
          await page.locator("#layer-down").click();
          assert.equal(await page.locator("#layer-current").textContent(), "Layer 3");
          await page.keyboard.press("Escape");
          assert.equal(await page.locator("#layer-picker").isVisible(), false);
          assert.equal(
            await page.locator("#layer-stack-button").evaluate((button) => button === document.activeElement),
            true,
          );
          await assertInspector(page, true);
          await page.keyboard.press("Enter");
          await page.getByRole("button", { name: "Focus layer 4", exact: true }).click();
          assert.equal(await page.locator("#layer-current").textContent(), "Layer 4");
          assert.equal(await page.locator("#selected-layer").textContent(), "L4");
          assert.equal(await page.locator("#layer-picker").isVisible(), false);
          await openDetails(page);
          await page.locator("#weight-view").click();
          assert.match(await page.locator("#weight-detail").textContent(), /Load the model/);
          await page.locator("#activity-view").click();
          assert.equal(await page.locator("#activity-view").getAttribute("aria-pressed"), "true");
          assert.equal(await page.locator("#weight-view").getAttribute("aria-pressed"), "false");
          await page.locator("#activity-view").click();

          await workspaceAction(page, "toolbar-settings");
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
    for (const [name, viewport] of [
      ["desktop", { width: 1440, height: 1000 }],
      ["mobile", { width: 390, height: 844 }],
    ]) {
      await t.test(
        `${name} populated recipe disclosures and pinned actions`,
        { timeout: 30_000 },
        async () => {
          const context = await browser.newContext({ viewport });
          const page = await context.newPage();
          page.setDefaultTimeout(8_000);
          const errors = [];
          page.on("pageerror", (error) => errors.push(error.message));
          try {
            await page.goto(origin);
            await page.evaluate(() =>
              localStorage.setItem(
                "neuron-studio-v1",
                JSON.stringify({
                  layer: 0,
                  neuron: 1000,
                  prompt: "A preserved recipe prompt.",
                  neurons: Array.from({ length: 24 }, (_, layer) => ({
                    layer,
                    neuron: 1000 + layer,
                    dose: -0.75,
                    mode: "add",
                    enabled: false,
                  })),
                  concepts: [
                    {
                      word: "ocean",
                      gains: Array.from({ length: 32 }, (_, layer) => (layer < 2 ? 0.5 : 0)),
                      amplitude: 0.5,
                      unit: "measured",
                      locked: false,
                      cumulative: false,
                      enabled: true,
                    },
                    {
                      word: "forest",
                      gains: Array.from({ length: 32 }, (_, layer) => (layer === 4 ? 1 : 0)),
                      amplitude: 1,
                      unit: "norm",
                      locked: false,
                      cumulative: false,
                      enabled: false,
                    },
                  ],
                }),
              ),
            );
            await page.reload();
            await page.waitForFunction(() => window.neuronStudio);
            assert.equal(await page.locator("#mobile-context").isVisible(), false);
            await checkConceptDisclosures(page);
            await checkMobileContext(page, name === "mobile");
            await checkPopulatedInspector(page, name === "mobile");
            assert.equal(await page.locator("#prompt").inputValue(), "A preserved recipe prompt.");
            assert.deepEqual(errors, []);
          } finally {
            await context.close();
          }
        },
      );
    }
    await t.test("responsive workspace stays docked and accessible", { timeout: 45_000 }, async (t) => {
      for (const viewport of [
        { width: 901, height: 700 },
        { width: 1024, height: 768 },
        { width: 390, height: 844 },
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
            await checkSimultaneousPanes(page);
            await checkWorkspaceMenu(page);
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
            await assertDetails(page, true);
            await page.locator("#collapse-explore").click();
            await assertDetails(page, false);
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

    await t.test("side panes fit and restore across viewport changes", { timeout: 30_000 }, async () => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
      const page = await context.newPage();
      page.setDefaultTimeout(8_000);
      try {
        await page.goto(origin);
        await page.waitForFunction(() => window.neuronStudio);
        await page.locator("#results-toggle").click();
        await checkSimultaneousPanes(page);
        for (const [handle, key] of [
          ["#explore-resize", "ArrowRight"],
          ["#inspector-resize", "ArrowLeft"],
        ]) {
          await page.locator(handle).focus();
          await page.keyboard.press(key);
        }
        const wide = await assertLayout(page);
        assert.ok(Math.abs(wide.details.width - 344) <= 1);
        assert.ok(Math.abs(wide.inspector.width - 424) <= 1);
        const state = await recipe(page);
        for (const viewport of [
          { width: 901, height: 700 },
          { width: 390, height: 844 },
          { width: 1440, height: 1000 },
        ]) {
          await page.setViewportSize(viewport);
          await assertDetails(page, true);
          await assertInspector(page, true);
          await assertResults(page, true);
          await assertLayout(page);
          await page.locator("#word-input").fill("ocean preserved");
          await page.locator("#recipe-menu-button").click();
          assert.equal(
            await page.locator("#recipe-menu").isVisible(),
            true,
            "steering controls remain reachable by scrolling",
          );
          await page.locator("#recipe-menu-button").click();
          const selected = await page.locator("#selected-neuron").textContent();
          await page.locator("#neuron-next").click();
          assert.notEqual(await page.locator("#selected-neuron").textContent(), selected);
          await page.locator("#neuron-previous").click();
          assert.equal(await page.locator("#selected-neuron").textContent(), selected);
          assert.deepEqual(await recipe(page), state);
          await assertLayout(page);
        }
        const restored = await assertLayout(page);
        assert.ok(
          Math.abs(restored.details.width - wide.details.width) <= 1,
          "requested Details width is restored",
        );
        assert.ok(
          Math.abs(restored.inspector.width - wide.inspector.width) <= 1,
          "requested Steering width is restored",
        );
        assert.equal(await page.locator("#word-input").inputValue(), "ocean preserved");
      } finally {
        await context.close();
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
