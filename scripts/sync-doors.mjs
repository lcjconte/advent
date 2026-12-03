#!/usr/bin/env node
// Mirror a local folder of doors to the R2 bucket.
//
//   node scripts/sync-doors.mjs [dir] [--local] [--force] [--dry-run]
//
// dir        folder with 1.txt, 1.jpg / 1.jpeg / 1.png … 24.*   (default: local/doors)
// --local    target the local dev bucket (wrangler dev) instead of the live one
// --force    re-upload everything, ignoring what was synced before
// --dry-run  only print what would happen
//
// Remote layout: doors/N.txt (text) and doors/N.img (picture; its content type
// is stored with the object). Wrangler can't list a bucket, so the script
// remembers what it uploaded in <dir>/.r2-sync-<remote|local>.json. It uploads
// new or changed files and deletes remote doors whose local files are gone.

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const BUCKET = "advent";
const TYPES = {
  txt: "text/plain; charset=utf-8",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
};
const BIG_IMAGE = 1.5 * 1024 * 1024;

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = f => args.includes(f);
const dir = resolve(args.find(a => !a.startsWith("--")) ?? join(root, "local/doors"));
const target = flag("--local") ? "local" : "remote";
const dry = flag("--dry-run");
const statePath = join(dir, `.r2-sync-${target}.json`);
const wrangler = join(root, "node_modules/.bin/wrangler");

if (!existsSync(dir)) fail(`No such folder: ${dir}`);

// Collect the desired remote state: key -> { file, type, hash }.
const want = {};
const problems = [];
for (const name of readdirSync(dir).sort((a, b) => (parseInt(a) || 99) - (parseInt(b) || 99))) {
  if (name.startsWith(".")) continue;
  const m = name.match(/^(\d{1,2})\.(txt|jpe?g|png)$/i);
  const n = m && +m[1];
  if (!m || n < 1 || n > 24) { problems.push(`skipping ${name} (expected 1–24 .txt/.jpg/.jpeg/.png)`); continue; }
  const ext = m[2].toLowerCase();
  const key = `doors/${n}.${ext === "txt" ? "txt" : "img"}`;
  if (want[key]) fail(`Door ${n} has two pictures (${want[key].name}, ${name}); keep one.`);
  const file = join(dir, name);
  if (ext !== "txt" && statSync(file).size > BIG_IMAGE)
    problems.push(`${name} is ${(statSync(file).size / 1048576).toFixed(1)} MB; consider shrinking it for phones`);
  want[key] = { name, file, type: TYPES[ext], hash: sha256(file) };
}
problems.forEach(p => console.warn(`⚠️  ${p}`));

const prev = !flag("--force") && existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : {};
const state = { ...prev };

const uploads = Object.entries(want).filter(([k, w]) =>
  !prev[k] || prev[k].hash !== w.hash || prev[k].type !== w.type);
const deletes = Object.keys(prev).filter(k => !want[k]);

if (!uploads.length && !deletes.length) { console.log(`✔ ${target} bucket already up to date.`); process.exit(0); }

for (const [key, w] of uploads) {
  console.log(`↑ ${w.name} → ${key} (${w.type})`);
  if (dry) continue;
  run("put", `${BUCKET}/${key}`, `--file=${w.file}`, `--content-type=${w.type}`);
  state[key] = { hash: w.hash, type: w.type };
  save();
}
for (const key of deletes) {
  console.log(`✗ ${key}`);
  if (dry) continue;
  run("delete", `${BUCKET}/${key}`);
  delete state[key];
  save();
}
console.log(dry ? "(dry run: nothing changed)" : `✔ Synced to ${target} bucket.`);

function run(cmd, ...rest) {
  try {
    execFileSync(wrangler, ["r2", "object", cmd, ...rest, `--${target}`], { cwd: root, stdio: "pipe" });
  } catch (e) {
    fail(`wrangler r2 object ${cmd} failed:\n${e.stderr?.toString() || e.message}`);
  }
}
function save() { writeFileSync(statePath, JSON.stringify(state, null, 2) + "\n"); }
function sha256(file) { return createHash("sha256").update(readFileSync(file)).digest("hex"); }
function fail(msg) { console.error(`✘ ${msg}`); process.exit(1); }
