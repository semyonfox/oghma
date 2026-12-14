#!/usr/bin/env node
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

const ROOT = process.cwd();
const STATIC_DIR = path.join(ROOT, ".next", "static");

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, out);
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

if (!existsSync(STATIC_DIR)) {
  process.stdout.write(
    JSON.stringify({ "bundle.static": { available: 0 } }, null, 2) + "\n",
  );
  process.exit(0);
}

const files = walk(STATIC_DIR);
let jsCount = 0;
let jsRawBytes = 0;
let jsGzipBytes = 0;
let jsLargestRawBytes = 0;
let jsLargestGzipBytes = 0;

let cssCount = 0;
let cssRawBytes = 0;
let cssGzipBytes = 0;

let otherBytes = 0;

for (const file of files) {
  const ext = path.extname(file).toLowerCase();
  const buf = readFileSync(file);
  const raw = buf.length;

  if (ext === ".js" || ext === ".mjs") {
    const gz = gzipSync(buf, { level: 6 }).length;
    jsCount++;
    jsRawBytes += raw;
    jsGzipBytes += gz;
    if (raw > jsLargestRawBytes) jsLargestRawBytes = raw;
    if (gz > jsLargestGzipBytes) jsLargestGzipBytes = gz;
  } else if (ext === ".css") {
    const gz = gzipSync(buf, { level: 6 }).length;
    cssCount++;
    cssRawBytes += raw;
    cssGzipBytes += gz;
  } else if (ext !== ".map") {
    otherBytes += statSync(file).size;
  }
}

const scenarios = {
  "bundle.static": {
    available: 1,
    js_chunk_count: jsCount,
    js_raw_bytes: jsRawBytes,
    js_gzip_bytes: jsGzipBytes,
    js_largest_raw_bytes: jsLargestRawBytes,
    js_largest_gzip_bytes: jsLargestGzipBytes,
    css_file_count: cssCount,
    css_raw_bytes: cssRawBytes,
    css_gzip_bytes: cssGzipBytes,
    other_static_bytes: otherBytes,
    total_static_gzip_bytes: jsGzipBytes + cssGzipBytes + otherBytes,
  },
};

process.stdout.write(JSON.stringify(scenarios, null, 2) + "\n");
