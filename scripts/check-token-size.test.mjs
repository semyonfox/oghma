import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  BASELINE_PATH,
  TOKEN_LIMIT,
  estimateTokens,
  evaluate,
} from "./check-token-size.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const script = join(root, "scripts/check-token-size.mjs");
const big = Buffer.from("x".repeat(TOKEN_LIMIT * 4 + 1));

test("files over the limit are blocked unless skipped or baselined", () => {
  const { blocked, skipped } = evaluate(
    [
      { path: "src/big.ts", content: big },
      { path: "src/ok.ts", content: Buffer.from("x".repeat(TOKEN_LIMIT * 4)) },
      { path: "apps/mobile/package-lock.json", content: big },
      { path: "src/api/__generated__/client.ts", content: big },
      {
        path: "src/api/client.ts",
        content: Buffer.concat([Buffer.from("// @generated\n"), big]),
      },
      {
        path: "public/pdf.worker.js",
        content: Buffer.concat([Buffer.from("/* @licstart */\n"), big]),
      },
      {
        path: "public/logo.png",
        content: Buffer.concat([Buffer.from([0x89, 0]), big]),
      },
      { path: "src/old.ts", content: big },
    ],
    new Set(["src/old.ts"]),
  );
  assert.deepEqual(
    blocked.map((file) => file.path),
    ["src/big.ts"],
  );
  assert.deepEqual(
    skipped.map(({ path, reason }) => `${reason}:${path}`),
    [
      "lockfile:apps/mobile/package-lock.json",
      "generated:src/api/__generated__/client.ts",
      "generated:src/api/client.ts",
      "vendored:public/pdf.worker.js",
      "binary:public/logo.png",
    ],
  );
});

test("every baseline entry still exists and is still over the limit", () => {
  const { files } = JSON.parse(readFileSync(join(root, BASELINE_PATH), "utf8"));
  const stale = files.filter((path) => {
    const file = join(root, path);
    return (
      !existsSync(file) ||
      estimateTokens(readFileSync(file).length) <= TOKEN_LIMIT
    );
  });
  assert.deepEqual(
    stale,
    [],
    `remove these from ${BASELINE_PATH}, the baseline may only shrink`,
  );
});

test("the hook checks what is staged, not the working tree", (t) => {
  const repo = mkdtempSync(join(tmpdir(), "token-size-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync("git", args, { cwd: repo, encoding: "utf8" });
  const hook = () =>
    spawnSync("node", [script], { cwd: repo, encoding: "utf8" });
  git("init", "-q");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "test");

  writeFileSync(join(repo, "big.tsx"), big);
  writeFileSync(join(repo, "small.ts"), "export const a = 1;\n");
  git("add", "big.tsx", "small.ts");
  const blocked = hook();
  assert.equal(blocked.status, 1);
  assert.match(blocked.stderr, /big\.tsx: 20,001 bytes, about 5,001 tokens/);
  assert.match(blocked.stderr, /one component per file/);
  assert.doesNotMatch(blocked.stderr, /small\.ts/);

  // shrinking the working copy alone does not help, the staged blob is what lands
  writeFileSync(join(repo, "big.tsx"), "export {};\n");
  assert.equal(hook().status, 1);
  git("add", "big.tsx");
  assert.equal(hook().status, 0);
  git("commit", "-qm", "init", "--no-verify");

  // adding to the baseline is refused, it may only shrink
  writeFileSync(join(repo, "big.tsx"), big);
  mkdirSync(join(repo, "scripts"));
  writeFileSync(join(repo, BASELINE_PATH), JSON.stringify({ files: [] }));
  git("add", ".");
  git("commit", "-qm", "baseline", "--no-verify");
  writeFileSync(
    join(repo, BASELINE_PATH),
    JSON.stringify({ files: ["big.tsx"] }),
  );
  git("add", ".");
  const grown = hook();
  assert.equal(grown.status, 1);
  assert.match(grown.stderr, /big\.tsx was added to .*may only shrink/);
});
