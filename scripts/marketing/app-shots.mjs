// Captures phone-size screenshots of the local app with headless Chrome over the DevTools protocol.
// node shots.mjs <session-cookie> <outdir> <scheme> name=#/hash[@scrollY] ...
import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";

const [cookie, outDir, scheme, ...pages] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const PORT = 9333;
const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
  "--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${outDir}/.profile`, "--hide-scrollbars", "--no-first-run", "about:blank",
], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let target;
for (let i = 0; i < 50 && !target; i++) {
  await sleep(200);
  try { target = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === "page"); } catch {}
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let seq = 0;
const waiting = new Map();
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
});
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++seq;
  waiting.set(id, (m) => (m.error ? reject(new Error(method + ": " + m.error.message)) : resolve(m.result)));
  ws.send(JSON.stringify({ id, method, params }));
});
const evaluate = async (expr) => (await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true })).result.value;

await send("Page.enable");
await send("Runtime.enable");
await send("Network.enable");
await send("Network.setCookie", { name: "session", value: cookie, domain: "app.localhost", path: "/", httpOnly: true });
await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }] });
await send("Emulation.setTouchEmulationEnabled", { enabled: true });

await send("Page.navigate", { url: "http://app.localhost:8787/#/" });
await sleep(3000);

for (const spec of pages) {
  const [name, rest] = spec.split("=");
  const [hash, action] = rest.split("@");
  await evaluate(`location.hash = ${JSON.stringify(hash)}`);
  await sleep(2500);
  if (action?.startsWith("js:")) { await evaluate(decodeURIComponent(action.slice(3))); await sleep(1800); }
  else if (action) { await evaluate(`(document.scrollingElement.scrollTop = ${Number(action)}, document.querySelector('main, #app') && 0)`); await sleep(600); }
  await evaluate("document.querySelectorAll('.toast, [popover]:popover-open').forEach(e => { try { e.hidePopover?.() } catch {} })");
  const { data } = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${outDir}/${name}.png`, Buffer.from(data, "base64"));
  console.log("saved", name);
}
ws.close();
chrome.kill();
