import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { allTools } from "../../src/tools/index.ts";

// TOOL_MANIFEST.md is the human inventory, so it has to list exactly what registers
const manifest = readFileSync(new URL("../../TOOL_MANIFEST.md", import.meta.url), "utf8");
const manifestNames = [...manifest.matchAll(/^\| (canvas_[a-z0-9_]+) \|/gm)].map((match) => match[1]);
const registeredNames = allTools.map((tool) => tool.name);

describe("tool registry", () => {
    it("names every tool canvas_<verb>_<noun> in snake case, once", () => {
        expect(registeredNames.filter((name) => !/^canvas_[a-z]+(_[a-z0-9]+)+$/.test(name))).toEqual([]);
        expect(new Set(registeredNames).size).toBe(registeredNames.length);
    });

    it("lists each registered tool in TOOL_MANIFEST.md exactly once", () => {
        expect([...manifestNames].sort()).toEqual([...registeredNames].sort());
    });
});
