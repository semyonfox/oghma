import { zipSync, strToU8 } from "fflate";
import postgres from "postgres";
import { expect, test } from "../fixtures";

test.use({ bypassCSP: true });
test.setTimeout(240_000);

const NOTE = `# Lighthouse signalling

A made-up note for looking at how imported notes are drawn. It builds on [[Fog horns|the fog horn note]] and [[Harbour maths#Beam width]].

> [!abstract] What this lecture covers
> How a lamp, a lens and a **timer** make one signal, and why ships can tell two lighthouses apart.

> [!info] Source
> Slides 4 to 12 of the invented harbour deck, with a [normal link](https://example.com).

> [!example]- Worked example, folded in Obsidian
> 1. The lamp turns once every 10 seconds.
> 2. Two flashes per turn give a period of 5 seconds.

> [!warning]
> A callout with no title of its own.

> [!question] Check yourself
> Why does the lens matter more than the lamp?

> [!success] Answer
> It concentrates the light, so $I = P / A$ grows as the beam narrows.

![[beam.png]]

| Signal | Period |
| --- | --- |
| [[Fog horns]] | 30 s |
| Lamp | 5 s |

A plain quote still looks like a quote:

> Nothing special here.

This one points nowhere: [[A note that does not exist]]. And \`[[code stays code]]\`.
`;

test("look at imported notes", async ({ loggedInPage: page }) => {
  const problems: string[] = [];
  page.on("dialog", (d) => void d.accept());
  page.on("console", (m) => { if (m.type() === "error") { problems.push(m.text()); console.log("CONSOLE", m.text().slice(0, 300)); } });
  page.on("pageerror", (e) => problems.push(`page error: ${e.message}`));
  const shot = (name: string) => page.screenshot({ path: `test-results/look/${name}.png` });
  const theme = async (mode: "light" | "dark") => {
    await page.emulateMedia({ colorScheme: mode });
    await page.evaluate((m) => {
      localStorage.setItem("ogma-theme", m);
      document.documentElement.classList.remove("light", "dark");
      document.documentElement.classList.add(m);
    }, mode);
    await page.waitForTimeout(400);
  };

  const png = await page.evaluate(() => {
    const c = document.createElement("canvas"); c.width = 640; c.height = 260;
    const g = c.getContext("2d")!;
    g.fillStyle = "#16324f"; g.fillRect(0, 0, 640, 260);
    g.fillStyle = "#ffd166"; g.beginPath(); g.moveTo(80, 130); g.lineTo(620, 30); g.lineTo(620, 230); g.fill();
    g.fillStyle = "#ffffff"; g.fillRect(50, 90, 40, 150);
    return c.toDataURL("image/png").split(",")[1];
  });
  const files = {
    "Harbour course/Lighthouse signalling.md": strToU8(NOTE),
    "Harbour course/Fog horns.md": strToU8("# Fog horns\n\nBack to [[Lighthouse signalling]].\n"),
    "Harbour course/Harbour maths.md": strToU8("# Harbour maths\n\n## Beam width\n\nInvented.\n"),
    "Harbour course/beam.png": new Uint8Array(Buffer.from(png, "base64")),
  };
  const upload = async (extra: Record<string, Uint8Array> = {}) =>
    page.locator("#vault-import-file").setInputFiles({
      name: "harbour.zip", mimeType: "application/zip", buffer: Buffer.from(zipSync({ ...files, ...extra })),
    });

  await page.goto("/settings#data");
  await expect(page.locator("#vault-import-file")).toBeEnabled();
  await upload();
  const go = page.getByRole("button", { name: "Import", exact: true });
  await expect(go).toBeVisible({ timeout: 60_000 });
  for (const [size, width] of [["desktop", 1280], ["phone", 390]] as const) {
    await page.setViewportSize({ width, height: 900 });
    for (const mode of ["light", "dark"] as const) {
      await theme(mode); await go.scrollIntoViewIfNeeded(); await shot(`preview-${size}-${mode}`);
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await go.click();
  await expect(page.getByText("Import complete!").first()).toBeVisible({ timeout: 60_000 });
  await page.getByText("Import complete!").first().scrollIntoViewIfNeeded();
  await shot("import-done");

  const sql = postgres(process.env.DATABASE_URL!.split("?")[0]);
  const find = async () => sql<{ note_id: string; title: string; content: string }[]>`
    SELECT n.note_id, n.title, n.content FROM app.vault_import_items i JOIN app.notes n USING (note_id)
    WHERE n.deleted_at IS NULL AND NOT n.is_folder ORDER BY n.title`;
  const before = await find();
  console.log("imported", before.map((n) => n.title));
  const main = before.find((n) => n.title.startsWith("Lighthouse"))!;

  for (const [size, width, height] of [["desktop", 1280, 2000], ["phone", 390, 2300]] as const) {
    await page.setViewportSize({ width, height });
    for (const mode of ["light", "dark"] as const) {
      await page.goto(`/notes/${main.note_id}`);
      await expect(page.locator("blockquote.oghma-callout").first()).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(2500);
      console.log("picture drawn", await page.locator("img.oghma-wiki-media").evaluateAll((all) => all.map((i) => (i as HTMLImageElement).naturalWidth)));
      await theme(mode); await shot(`note-${size}-${mode}`);
      console.log(size, mode, "sideways scroll", await page.evaluate(() => document.documentElement.scrollWidth > innerWidth));
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/notes/${main.note_id}`);
  await page.getByText("the fog horn note").first().click();
  await page.waitForTimeout(3000);
  await shot("after-link-click");
  console.log("link opened", page.url().includes(before.find((n) => n.title.startsWith("Fog"))!.note_id));
  const after = await find();
  console.log("saved text unchanged", JSON.stringify(after) === JSON.stringify(before), "equals the zip", main.content.trim() === NOTE.trim());

  await page.goto("/settings#data");
  await expect(page.locator("#vault-import-file")).toBeEnabled();
  // a person can't pick a file before the page has settled
  await page.waitForTimeout(4000);
  await upload({ "Harbour course/Fog horns.md": strToU8("# Fog horns\n\nChanged in the vault.\n") });
  await expect(go).toBeVisible({ timeout: 60_000 });
  await go.scrollIntoViewIfNeeded(); await shot("second-import-one-changed");
  await page.getByRole("button", { name: "Cancel", exact: true }).first().click();
  await page.waitForTimeout(1500);
  await page.goto("/settings#data");
  await expect(page.locator("#vault-import-file")).toBeEnabled();
  await page.waitForTimeout(2000);
  const undo = page.getByRole("button", { name: "Undo this import" });
  console.log("undo still offered after a cancelled second import", await undo.isVisible());
  await shot("after-cancelled-second-import");
  if (await undo.isVisible()) {
    await undo.click();
    await page.waitForTimeout(1500);
    await shot("undo-asked");
    const ok = page.getByRole("dialog").getByRole("button").last();
    if (await ok.isVisible()) { await ok.click(); await page.waitForTimeout(3000); }
    await shot("undone");
    console.log("notes left after undo", (await find()).length);
  }
  await sql.end();
  console.log("console errors", JSON.stringify([...new Set(problems)].slice(0, 12)));
});
