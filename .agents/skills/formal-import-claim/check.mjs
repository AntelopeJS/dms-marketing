#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkSpec, EXIT } from "@antelopejs/tooling-configs/formal";

const dir = path.dirname(fileURLToPath(import.meta.url));

/** The findings of each configuration, with the states in TLC's shortest counterexample, in run order. */
const CONFIGS = {
  Crash: { ci: {}, full: {} },
  Stall: {
    ci: { OneWriter: 14, StoredOnce: 29 },
    full: { OneWriter: 14, StoredOnce: 30, NothingLost: 37 },
  },
};

const args = process.argv.slice(2);
if (args.some((arg) => arg !== "--full")) {
  console.error("usage: node check.mjs [--full]");
  process.exit(EXIT.tool);
}
const mode = args.includes("--full") ? "full" : "ci";

for (const [config, findings] of Object.entries(CONFIGS)) {
  await checkSpec({
    dir,
    spec: "ImportClaimRules",
    config: mode === "full" ? config : `${config}.ci`,
    findings: findings[mode],
  });
}
