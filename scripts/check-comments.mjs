import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, writeFileSync } from "node:fs";
import { parse } from "@typescript-eslint/parser";
import postcss from "postcss";
import { skipReason } from "./check-token-size.mjs";

const baselines = [
  ["src/lib/", "scripts/comment-baseline-lib.json"],
  ["src/__tests__/", "scripts/comment-baseline-tests.json"],
  ["", "scripts/comment-baseline.json"],
];
const excluded =
  /(^|\/)(__fixtures__|fixtures|__snapshots__)\/|(^|\/)fixtures\.[^/]+$|^src\/lib\/canvas-mcp\/|^database\/migrations\//;
const ecmaScript = /\.[cm]?[jt]sx?$/;
const hashComments =
  /\.(?:sh|ya?ml|toml|conf|service|timer)$|(?:^|\/)(?:Dockerfile(?:\.[^/]+)?|\.husky\/[^/]+)$/;
const otherSource = /\.(?:kt|gradle|css|sql|xml|py)$/;
const directives = [
  /^(?:!\/|\/?\s*<reference\b|ADR-\d{4}\b[^\n]*$)/,
  /^(?:eslint(?:-\w+)*|@ts-(?:expect-error|ignore|nocheck|check)|@vitest-environment(?:-options)?)(?=\s|:|$)/,
  /^(?:nolint|pragma|shellcheck|noqa|type:\s*ignore|fmt:\s*(?:on|off|skip)|prettier-ignore)(?=\s|:|$)/i,
  /^(?:istanbul\s+ignore|c8\s+ignore|@vite-ignore|(?:@|#)\s*__(?:NO_SIDE_EFFECTS|PURE)__)(?=\s|$)/,
  /^(?:syntax|escape)=/,
  /(?:SPDX-License-Identifier:|@license\b|Copyright\s+(?:\(c\)\s*)?\d{4}|Licensed under (?:the )?|(?:extracted|adapted) from Notea)/i,
  /^\*.*^\s*\*?\s*@(type|typedef|callback|template|satisfies|deprecated)\b/ms,
];

function exempt(value) {
  return directives.some((directive) => directive.test(value.trim()));
}

function patternComments(path, source) {
  if (path.endsWith(".css")) {
    const comments = [];
    postcss.parse(source, { from: path }).walkComments(({ source: location, text }) => {
      comments.push({
        range: [location.start.offset, location.end.offset],
        value: text,
      });
    });
    return comments;
  }
  let pattern;
  if (hashComments.test(path)) {
    pattern = /^[ \t]*(?<comment>#.*)$/gm;
  } else if (path.endsWith(".xml")) {
    pattern = /<!\[CDATA\[[\s\S]*?\]\]>|(?<comment><!--[\s\S]*?-->)/g;
  } else if (path.endsWith(".sql")) {
    pattern = /'(?:''|[^'])*'|"(?:""|[^"])*"|(?<comment>--[^\n]*|\/\*[\s\S]*?\*\/)/g;
  } else {
    pattern = /"""[\s\S]*?"""|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?<comment>\/\/[^\n]*|\/\*[\s\S]*?\*\/)/g;
  }
  const matches = [];
  for (const match of source.matchAll(pattern)) {
    const { comment } = match.groups;
    if (comment === undefined) continue;
    const start = match.index + match[0].length - comment.length;
    const value = comment.replace(/^(?:<!--|\/\*|\/\/|--|#)|(?:-->|\*\/)$/g, "");
    matches.push({ range: [start, start + comment.length], value });
  }
  return matches;
}

const pythonComments = String.raw`
import io, json, sys, tokenize
files = json.load(sys.stdin)
for name in files:
    with tokenize.open(name) as f:
        source = f.read()
    lines = source.splitlines(keepends=True)
    offsets = [0]
    for line in lines:
        offsets.append(offsets[-1] + len(line.encode("utf-16-le")) // 2)
    comments = []
    for token in tokenize.generate_tokens(io.StringIO(source).readline):
        if token.type == tokenize.COMMENT:
            row, col = token.start
            start = offsets[row - 1] + len(lines[row - 1][:col].encode("utf-16-le")) // 2
            end = start + len(token.string.encode("utf-16-le")) // 2
            comments.append(dict(range=[start, end], value=token.string[1:]))
    print(json.dumps([name, comments]))
`;

function inventory(paths) {
  const sources = new Map();
  for (const path of paths) {
    const content = readFileSync(path);
    const reason = skipReason(path, content.subarray(0, 2048));
    if (!reason) sources.set(path, content.toString("utf8"));
  }

  const entries = [];
  const python = [...sources.keys()].filter((path) => path.endsWith(".py"));
  const pythonEntries = python.length === 0
    ? new Map()
    : new Map(
      execFileSync("python3", ["-c", pythonComments], {
        encoding: "utf8",
        input: JSON.stringify(python),
      }).trimEnd().split("\n").map((line) => JSON.parse(line)),
    );

  for (const [path, source] of sources) {
    const comments = ecmaScript.test(path)
      ? parse(source, {
        filePath: path,
        jsx: true,
        comment: true,
        range: true,
      }).comments
      : (pythonEntries.get(path) ?? patternComments(path, source));
    for (const { range: [start, end], value } of comments) {
      if (exempt(value)) continue;
      entries.push({ path, start, end, value });
    }
  }
  return entries;
}

const root = execFileSync("git", ["rev-parse", "--show-toplevel"], {
  encoding: "utf8",
}).trimEnd();
process.chdir(root);
const paths = execFileSync(
  "git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
  { encoding: "utf8" },
).split("\0").filter((path) =>
  !excluded.test(path)
  && (ecmaScript.test(path) || hashComments.test(path) || otherSource.test(path))
  && existsSync(path) && lstatSync(path).isFile()
);
const entries = inventory([...new Set(paths)].sort());

if (process.argv.includes("--inventory")) {
  for (const item of entries) console.log(JSON.stringify(item));
} else {
  const counts = new Map(baselines.map(([, file]) => [file, new Map()]));
  for (const { path } of entries) {
    const [prefix, file] = baselines.find(([prefix]) => path.startsWith(prefix));
    const key = path.slice(prefix.length);
    const bucket = counts.get(file);
    bucket.set(key, (bucket.get(key) ?? 0) + 1);
  }
  for (const [prefix, file] of baselines) {
    const actual = counts.get(file);
    if (process.argv.includes("--update")) {
      writeFileSync(file, JSON.stringify(Object.fromEntries(actual), null, 2) + "\n");
      continue;
    }
    const baseline = new Map(Object.entries(JSON.parse(readFileSync(file, "utf8"))));
    for (const path of new Set([...actual.keys(), ...baseline.keys()])) {
      const current = actual.get(path) ?? 0;
      const allowed = baseline.get(path) ?? 0;
      if (current === allowed && (current !== 0 || !baseline.has(path))) continue;
      console.error(
        `${prefix}${path}: ${current} comments, baseline ${allowed}. Remove redundant comments or update ${file} with the source change.`,
      );
      process.exitCode = 1;
    }
  }
}
