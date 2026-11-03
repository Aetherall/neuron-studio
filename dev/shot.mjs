// Screenshot the UI without loading the model.
// Usage: node dev/shot.mjs [state ...] [--size=1600x900] [--out=/tmp/neuron-shots] [--eval="js"]
// A state is a name or names joined by "+", e.g. `map steering+word activity`.
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const root = fileURLToPath(new URL("..", import.meta.url));
const { chromium } = createRequire(import.meta.url)("playwright");
const args = process.argv.slice(2);
const option = (name, fallback) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const states = args.filter((a) => !a.startsWith("--"));
const [width, height] = option("size", "1600x900").split("x").map(Number);
const out = option("out", "/tmp/neuron-shots");
const extra = option("eval", null);

const fixture = {
  neurons: [
    { layer: 24, neuron: 3102, dose: 0.8, mode: "add", enabled: true },
    { layer: 13, neuron: 7956, dose: -1, mode: "add", enabled: true },
    { layer: 9, neuron: 4995, dose: 1.75, mode: "add", enabled: false },
  ],
  concepts: [
    {
      word: "ocean",
      gains: Array.from({ length: 32 }, (_, l) => (l >= 4 && l <= 24 ? +Math.sin(((l - 4) / 20) * Math.PI).toFixed(2) : 0)),
      amplitude: 0.35,
      unit: "measured",
      locked: false,
      cumulative: false,
      enabled: true,
    },
    {
      word: "jedi",
      gains: Array.from({ length: 32 }, (_, l) => (l === 12 ? 1 : 0)),
      amplitude: 1,
      unit: "measured",
      locked: false,
      cumulative: false,
      enabled: false,
    },
  ],
  layer: 14,
  neuron: 2604,
  settings: { maxNewTokens: 48 },
  prompt: "Write a short paragraph describing the ocean.",
};

const actions = {
  map: () => {},
  steering: () => document.querySelector("#expand-panel").click(),
  word: () => document.querySelector("#word-view").click(),
  card: () => document.querySelector("#neuron-card-view").click(),
  activity: () => document.querySelector("#activity-view").click(),
  impact: () => document.querySelector("#impact-view").click(),
  weights: () => document.querySelector("#weight-view").click(),
  samples: () => document.querySelector("#samples-button").click(),
  menu: () => document.querySelector("#explore-menu-button").click(),
  compare: () => {
    document.body.classList.add("inline-comparison");
    document.querySelector("#comparison").hidden = false;
  },
};

const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".png": "image/png" };
const server = createServer(async (req, res) => {
  let path = normalize(join(root, decodeURIComponent(new URL(req.url, "http://x").pathname)));
  if (path.endsWith("/")) path = join(path, "index.html");
  try {
    const body = await readFile(path);
    res.writeHead(200, { "content-type": types[extname(path)] ?? "application/octet-stream" }).end(body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const url = `http://127.0.0.1:${server.address().port}/`;

await mkdir(out, { recursive: true });
const browser = await chromium.launch({ executablePath: "/etc/profiles/per-user/aetherall/bin/chromium", args: ["--no-sandbox"] });
const errors = [];
try {
  for (const state of states.length ? states : ["map"]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    page.on("pageerror", (e) => errors.push(`${state}: ${e.message}`));
    await page.addInitScript((f) => localStorage.setItem("neuron-studio-v1", JSON.stringify(f)), fixture);
    await page.goto(url, { waitUntil: "load" });
    await page.waitForTimeout(300);
    for (const name of state.split("+")) {
      if (!actions[name]) throw new Error(`unknown state "${name}"; known: ${Object.keys(actions).join(", ")}`);
      await page.evaluate(actions[name]);
      await page.waitForTimeout(150);
    }
    if (extra) await page.evaluate(extra);
    await page.waitForTimeout(400);
    const file = join(out, `${state}.png`);
    await page.screenshot({ path: file });
    console.log(file);
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}
if (errors.length) console.log(`page errors:\n${errors.join("\n")}`);
