import { describe, expect, it } from "vitest";
import { parseWikiLink, pickWikiTarget, wikiTargetNames } from "@/lib/notes/wiki-links";

describe("finding the note an Obsidian link means", () => {
  it.each([
    ["a/2. Dens#Food#Berries|snacks", { target: "a/2. Dens", heading: "Berries", alias: "snacks" }],
    ["#Food", { target: "", heading: "Food", alias: null }],
    ["Dens", { target: "Dens", heading: null, alias: null }],
  ])("reads %s", (written, link) => {
    expect(parseWikiLink(written)).toEqual(link);
  });

  it("reads the Canvas file ID only from saved Canvas files", () => {
    const file = wikiTargetNames("fx101-foxes/src/canvas/files/3802390 - Dens.pdf");
    expect(file.canvasFileId).toBe("3802390");
    expect(file.names).toContain("dens.pdf");
    expect(wikiTargetNames("canvas/pages/420894 - Dens").canvasFileId).toBeNull();
  });

  const overview = (id: string, ...folders: string[]) => ({ id, folders });
  const folders = ["year-1", "fx101-fox-studies"];

  it("uses the course in the path when the app's folders differ from the vault", () => {
    const right = overview("right", "FX101-Fox-Studies", "Week 1");
    expect(pickWikiTarget(folders, [overview("wrong", "BD202-Birds"), right], ["BD202-Birds"])).toBe(right);
    expect(pickWikiTarget(folders, [overview("wrong", "BD202-Birds")], [])).toBe("missing");
  });

  it("prefers the course the link is in, and never guesses between equals", () => {
    const near = overview("near", "BD202-Birds");
    const far = overview("far", "FX101-Fox-Studies");
    expect(pickWikiTarget([], [far, near], ["BD202-Birds"])).toBe(near);
    expect(pickWikiTarget([], [far, near], [])).toBe("several");
  });
});
