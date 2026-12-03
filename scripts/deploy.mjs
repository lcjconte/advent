#!/usr/bin/env node
// Deploy the Worker to the custom domain kept outside the repo.
//
//   npm run deploy [-- extra wrangler deploy flags]
//
// The hostname comes from ADVENT_DOMAIN, either in the environment or in the
// gitignored local/config.env (next to local/secret.txt):
//
//   ADVENT_DOMAIN=advent.example.com

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const configFile = join(root, "local/config.env");
if (!process.env.ADVENT_DOMAIN && existsSync(configFile)) process.loadEnvFile(configFile);

const domain = process.env.ADVENT_DOMAIN?.trim();
if (!domain) {
  console.error(`✘ ADVENT_DOMAIN is not set. Put ADVENT_DOMAIN=advent.example.com in local/config.env.`);
  process.exit(1);
}

try {
  execFileSync(join(root, "node_modules/.bin/wrangler"),
    ["deploy", "--domain", domain, ...process.argv.slice(2)],
    { cwd: root, stdio: "inherit" });
} catch { process.exit(1); }
