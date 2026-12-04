// repository layout rules that used to live as prose in AGENTS.md and docs/README.md.
// runs on every PR from the test workflow, including docs-only changes
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import test from "node:test";

const root = new URL("../", import.meta.url);
const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" })
  .split("\0")
  .filter(Boolean);
const read = (path) => readFileSync(new URL(path, root), "utf8");

test("docs/README.md links every current doc", () => {
  const index = read("docs/README.md");
  const missing = tracked
    .filter((path) => /^docs\/.+\.md$/.test(path))
    .filter((path) => path !== "docs/README.md" && !path.startsWith("docs/history/"))
    .filter((path) => !index.includes(`](${path.slice("docs/".length)})`));
  assert.deepEqual(missing, [], "add each doc to the matching table in docs/README.md");
});

test("docs/history/README.md links every history record", () => {
  const index = read("docs/history/README.md");
  const missing = tracked
    .filter((path) => /^docs\/history\/[^/]+\.md$/.test(path) && path !== "docs/history/README.md")
    .filter((path) => !index.includes(`](${basename(path)})`));
  assert.deepEqual(missing, [], "add each finished record to docs/history/README.md");
});

test("docs topic directories use lowercase kebab-case file names", () => {
  // SECRETS.md is the retired uppercase pointer listed in docs/README.md
  const allowed = new Set(["README.md", "SECRETS.md"]);
  const misnamed = tracked
    .filter((path) => /^docs\/[^/]+\/[^/]+\.md$/.test(path))
    .filter((path) => !allowed.has(basename(path)))
    .filter((path) => !/^[a-z0-9]+(-[a-z0-9]+)*\.md$/.test(basename(path)));
  assert.deepEqual(misnamed, []);
});

test("docs/internal stays untracked", () => {
  assert.deepEqual(
    tracked.filter((path) => path.startsWith("docs/internal/")),
    [],
    "docs/internal is private, keep it out of commits",
  );
});

test("src/lib file names are kebab-case", () => {
  const misnamed = tracked
    .filter((path) => /^src\/lib\/.+\.tsx?$/.test(path) && !path.startsWith("src/lib/canvas-mcp/"))
    .filter((path) => !/^[a-z0-9]+(-[a-z0-9]+)*(\.[a-z0-9-]+)*\.tsx?$/.test(basename(path)));
  assert.deepEqual(misnamed, []);
});
