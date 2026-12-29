const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const test = it;

const PACKAGE_ROOT = path.join(__dirname, "..");

test("the dmsFrontend entry loads under plain Node, without the AntelopeJS path aliases", () => {
  const entry = require("../package.json").dmsFrontend;
  const exported = execFileSync(
    process.execPath,
    [
      "-e",
      "process.stdout.write(typeof require(process.argv[1]).frontendModule)",
      path.join(PACKAGE_ROOT, entry),
    ],
    {
      cwd: PACKAGE_ROOT,
      encoding: "utf8",
      env: { ...process.env, NODE_OPTIONS: "" },
    },
  );
  assert.equal(exported, "function");
});
