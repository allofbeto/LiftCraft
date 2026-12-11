// Local dev server: `npm run dev` (extra arguments pass through to wrangler dev).
//
// When wrangler.jsonc lists routes, `wrangler dev` rewrites every request's host to the first
// route (torchrep.com), so the Worker can't tell the app from the admin site. This runs
// wrangler dev from a copy of the config without routes, which keeps the real host:
//   site   http://localhost:8787         (the torchrep.com marketing site)
//   app    http://app.localhost:8787
//   admin  http://admin.localhost:8787   (browsers send *.localhost to this machine)
import { readFileSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = readFileSync(join(root, "wrangler.jsonc"), "utf8");
// Drop whole-line // comments, then trailing commas, so JSON.parse can read it.
const config = JSON.parse(
  source
    .split("\n")
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n")
    .replace(/,(\s*[}\]])/g, "$1"),
);
delete config.routes;

// Lives next to wrangler.jsonc so relative paths (src/, public/, migrations/) and .dev.vars still resolve.
const devConfig = join(root, ".wrangler.dev.json");
writeFileSync(devConfig, `${JSON.stringify(config, null, 2)}\n`);

console.log("Site:  http://localhost:8787\nApp:   http://app.localhost:8787\nAdmin: http://admin.localhost:8787\n");
const child = spawn("npx", ["wrangler", "dev", "-c", devConfig, "--port", "8787", "--test-scheduled", ...process.argv.slice(2)], {
  cwd: root,
  stdio: "inherit",
});
child.on("exit", (code) => process.exit(code ?? 0));
