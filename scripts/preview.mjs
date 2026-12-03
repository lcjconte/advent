#!/usr/bin/env node
// Preview the doors locally before pushing them live.
//
//   npm run preview [-- --day N] [-- --port P] [-- dir]
//
// Syncs the folder (default: local/doors) to the local dev bucket, starts
// wrangler dev with doors 1..N unlocked (default: all 24) and opens the browser.
// Nothing here touches the live bucket.

import { execFileSync, spawn } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);

function option(name, fallback) {
  const i = args.indexOf(name);
  if (i === -1) return fallback;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
}

const day = Number(option("--day", "24"));
const port = Number(option("--port", "8787"));
if (!Number.isInteger(day) || day < 0 || day > 24) fail("--day must be a whole number from 0 to 24");
if (!Number.isInteger(port) || port < 1) fail("--port must be a port number");
const dir = args.find(a => !a.startsWith("--"));

// 1. Mirror the doors into the local bucket.
try {
  execFileSync(process.execPath,
    [join(root, "scripts/sync-doors.mjs"), ...(dir ? [dir] : []), "--local"],
    { cwd: root, stdio: "inherit" });
} catch { process.exit(1); }

// 2. Start wrangler dev with the chosen day; --var overrides FORCE_DAY in .dev.vars.
const url = `http://localhost:${port}/?k=test`;
console.log(`\n🎄 Previewing as on ${day} December (doors 1–${day} open): ${url}\n`);
const dev = spawn(join(root, "node_modules/.bin/wrangler"),
  ["dev", "--port", String(port), "--var", `FORCE_DAY:${day}`, "--var", "SECRET:test"],
  { cwd: root, stdio: ["inherit", "pipe", "inherit"] });

// 3. Open the browser once the server is ready.
let opened = false;
dev.stdout.on("data", chunk => {
  process.stdout.write(chunk);
  if (!opened && /Ready on/.test(chunk.toString())) {
    opened = true;
    spawn("open", [url], { stdio: "ignore", detached: true }).unref();
  }
});
dev.on("exit", code => process.exit(code ?? 0));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => dev.kill(sig));

function fail(msg) { console.error(`✘ ${msg}`); process.exit(1); }
