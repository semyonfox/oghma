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

test("test mocks name modules that exist", () => {
  // vi.mock with a factory never loads the path, so a mock of a deleted or renamed
  // module keeps passing and the test stops covering the code it was written for
  const files = new Set(tracked);
  const resolves = (path) =>
    ["", ".ts", ".tsx", ".mjs", ".js", "/index.ts", "/index.tsx"].some((ext) => files.has(path + ext));
  const stale = tracked
    .filter((path) => /\.(test|spec)\.[cm]?[jt]sx?$|^src\/__tests__\/|^tests\//.test(path) && /\.[cm]?[jt]sx?$/.test(path))
    .filter((path) => !path.startsWith("src/lib/canvas-mcp/"))
    .flatMap((path) =>
      [...read(path).matchAll(/\bvi\.(?:mock|doMock|unmock|importActual)(?:<[^>]*>)?\(\s*["'`]([^"'`]+)["'`]/g)]
        .map((match) => match[1])
        .filter((spec) => spec.startsWith("@/") || spec.startsWith("."))
        .filter((spec) => {
          const target = spec.startsWith("@/")
            ? `src/${spec.slice(2)}`
            : new URL(spec, new URL(path, "file:///")).pathname.slice(1);
          return /\.[cm]?jsx?$/.test(spec) || !resolves(target);
        })
        .map((spec) => `${path} -> ${spec}`),
    );
  assert.deepEqual(stale, [], "drop the mock with the module it replaced, and use extensionless specifiers as imports do");
});
