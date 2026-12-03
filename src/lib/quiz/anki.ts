import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scheduler } from "node:timers/promises";
import { DatabaseSync } from "node:sqlite";
import { strToU8, zip } from "fflate";
import { z } from "zod";
import { AnkiPackageError, MAX_ANKI_COLLECTION_BYTES, readAnkiCollection } from "./anki-archive";
import {
  ANKI_FIELD_SEPARATOR,
  ANKI_MODEL_ID,
  MAX_ANKI_CARD_FIELD_BYTES,
  ankiTags,
  exportAnkiFields,
  importAnkiFields,
  type AnkiQuizFields,
} from "./anki-content";

export const MAX_ANKI_CARDS = 20_000;
const MAX_RENDERED_INPUT_BYTES = 24 * 1024 ** 2;
const MAX_METADATA_BYTES = 2 * 1024 ** 2;
const DECK_ID = ANKI_MODEL_ID + 1;
const OGHMA_GUID = /^oghma-([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/;

export interface AnkiExportCard extends AnkiQuizFields {
  cardId: string;
  sourceGuid: string | null;
  modified: Date;
  tags: readonly string[];
}

export interface AnkiImportCard extends AnkiQuizFields {
  guid: string;
  ordinal: number;
  tags: string[];
  sourceCardId: string | null;
}

const legacySchema = `
  CREATE TABLE col (
    id INTEGER PRIMARY KEY, crt INTEGER NOT NULL, mod INTEGER NOT NULL,
    scm INTEGER NOT NULL, ver INTEGER NOT NULL, dty INTEGER NOT NULL,
    usn INTEGER NOT NULL, ls INTEGER NOT NULL, conf TEXT NOT NULL,
    models TEXT NOT NULL, decks TEXT NOT NULL, dconf TEXT NOT NULL, tags TEXT NOT NULL
  );
  CREATE TABLE notes (
    id INTEGER PRIMARY KEY, guid TEXT NOT NULL, mid INTEGER NOT NULL,
    mod INTEGER NOT NULL, usn INTEGER NOT NULL, tags TEXT NOT NULL, flds TEXT NOT NULL,
    sfld INTEGER NOT NULL, csum INTEGER NOT NULL, flags INTEGER NOT NULL, data TEXT NOT NULL
  );
  CREATE TABLE cards (
    id INTEGER PRIMARY KEY, nid INTEGER NOT NULL, did INTEGER NOT NULL, ord INTEGER NOT NULL,
    mod INTEGER NOT NULL, usn INTEGER NOT NULL, type INTEGER NOT NULL, queue INTEGER NOT NULL,
    due INTEGER NOT NULL, ivl INTEGER NOT NULL, factor INTEGER NOT NULL, reps INTEGER NOT NULL,
    lapses INTEGER NOT NULL, left INTEGER NOT NULL, odue INTEGER NOT NULL, odid INTEGER NOT NULL,
    flags INTEGER NOT NULL, data TEXT NOT NULL
  );
  CREATE TABLE revlog (
    id INTEGER PRIMARY KEY, cid INTEGER NOT NULL, usn INTEGER NOT NULL, ease INTEGER NOT NULL,
    ivl INTEGER NOT NULL, lastIvl INTEGER NOT NULL, factor INTEGER NOT NULL,
    time INTEGER NOT NULL, type INTEGER NOT NULL
  );
  CREATE TABLE graves (usn INTEGER NOT NULL, oid INTEGER NOT NULL, type INTEGER NOT NULL);
  CREATE INDEX ix_notes_usn ON notes (usn);
  CREATE INDEX ix_cards_usn ON cards (usn);
  CREATE INDEX ix_revlog_usn ON revlog (usn);
  CREATE INDEX ix_cards_nid ON cards (nid);
  CREATE INDEX ix_cards_sched ON cards (did, queue, due);
  CREATE INDEX ix_revlog_cid ON revlog (cid);
  CREATE INDEX ix_notes_csum ON notes (csum);
`;

function deck(id: number, name: string) {
  return {
    id, name, mod: 0, usn: 0, dyn: 0, conf: 1, desc: "",
    collapsed: false, browserCollapsed: false, extendNew: 0, extendRev: 0,
    newToday: [0, 0], revToday: [0, 0], lrnToday: [0, 0], timeToday: [0, 0],
  };
}

async function writeLegacyCollection(path: string, name: string, cards: readonly AnkiExportCard[]) {
  const db = new DatabaseSync(path);
  try {
    db.exec(`PRAGMA page_size = 4096; PRAGMA max_page_count = ${MAX_ANKI_COLLECTION_BYTES / 4096};`);
    db.exec(legacySchema);
    db.exec("BEGIN");
    const now = Date.now();
    const seconds = Math.floor(now / 1000);
    const deckName = name.trim().replace(/::|[\x00-\x1f]/g, " ").trim() || "OghmaNotes";
    const deckId = deckName.toLowerCase() === "default" ? 1 : DECK_ID;
    const model = {
      id: ANKI_MODEL_ID, name: "OghmaNotes", type: 0, mod: 0, usn: 0, sortf: 0, did: deckId,
      css: ".card { font-family: sans-serif; font-size: 20px; line-height: 1.5; }",
      flds: ["Front", "Back", "Explanation", "OghmaData"].map((field, ord) => ({
        name: field, ord, sticky: false, rtl: false, font: "Arial", size: 20,
      })),
      tmpls: [{
        name: "Card 1", ord: 0, qfmt: "{{Front}}",
        afmt: "{{FrontSide}}<hr id=answer>{{Back}}{{#Explanation}}<p>{{Explanation}}</p>{{/Explanation}}",
        bqfmt: "", bafmt: "", did: null,
      }],
      req: [[0, "any", [0]]],
    };
    const defaultConfig = {
      id: 1, name: "Default", mod: 0, usn: 0, maxTaken: 60, autoplay: true, replayq: true, timer: 0,
      new: { delays: [1, 10], ints: [1, 4, 0], initialFactor: 2500, order: 1, perDay: 20, bury: false },
      rev: { perDay: 200, ease4: 1.3, ivlFct: 1, maxIvl: 36500, hardFactor: 1.2, bury: false },
      lapse: { delays: [10], mult: 0, minInt: 1, leechFails: 8, leechAction: 1 },
    };
    db.prepare(`INSERT INTO col VALUES (1, ?, ?, ?, 11, 0, 0, 0, ?, ?, ?, ?, '{}')`).run(
      seconds, now, now,
      JSON.stringify({ schedVer: 2, nextPos: cards.length + 1, curDeck: deckId, activeDecks: [deckId], curModel: ANKI_MODEL_ID }),
      JSON.stringify({ [ANKI_MODEL_ID]: model }),
      JSON.stringify({ 1: deck(1, "Default"), [deckId]: deck(deckId, deckName) }),
      JSON.stringify({ 1: defaultConfig }),
    );
    const note = db.prepare(`INSERT INTO notes VALUES (?, ?, ?, ?, -1, ?, ?, ?, ?, 0, '')`);
    const card = db.prepare(`INSERT INTO cards VALUES (?, ?, ?, 0, ?, -1, 0, 0, ?, 0, 0, 0, 0, 0, 0, 0, 0, '')`);
    for (const [index, item] of cards.entries()) {
      const fields = exportAnkiFields(item);
      if (Buffer.byteLength(fields) > MAX_ANKI_CARD_FIELD_BYTES) throw new AnkiPackageError("too_large");
      const plain = item.question_text.split(ANKI_FIELD_SEPARATOR).join("").replaceAll("\0", "");
      const checksum = createHash("sha1").update(plain).digest().readUInt32BE();
      const id = now + index;
      const modified = Math.floor(item.modified.getTime() / 1000);
      const guid = item.sourceGuid && OGHMA_GUID.test(item.sourceGuid) ? item.sourceGuid : `oghma-${item.cardId}`;
      const tags = ankiTags(item.tags);
      note.run(id, guid, ANKI_MODEL_ID, modified, tags.length ? ` ${tags.join(" ")} ` : "", fields, plain, checksum);
      card.run(id, id, deckId, modified, index + 1);
      if ((index + 1) % 250 === 0) await scheduler.yield();
    }
    db.exec("COMMIT");
  } catch (error) {
    if (error instanceof Error && "errcode" in error && error.errcode === 13) {
      throw new AnkiPackageError("too_large");
    }
    throw error;
  } finally {
    db.close();
  }
}

export async function exportAnkiPackage(name: string, cards: readonly AnkiExportCard[]) {
  if (cards.length > MAX_ANKI_CARDS) throw new AnkiPackageError("too_large");
  const dir = await mkdtemp(join(tmpdir(), "oghma-anki-"));
  const path = join(dir, "collection.anki2");
  try {
    await writeLegacyCollection(path, name, cards);
    const collection = await readFile(path);
    return await new Promise<Uint8Array>((resolve, reject) => {
      zip({ "collection.anki2": collection, media: strToU8("{}") }, { level: 1, consume: true }, (error, archive) => {
        if (error) reject(error);
        else resolve(archive);
      });
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const id = z.number().int();
const sourceNote = z.object({
  id,
  mid: id,
  guid: z.string().regex(/^[!-~]{1,128}$/),
  tags: z.string().max(32_768),
  flds: z.string().max(MAX_ANKI_CARD_FIELD_BYTES),
});
const sourceCard = z.object({ nid: id, did: id, ord: id.min(0).max(65_534) });
const legacyMetadata = z.object({
  models: z.string().max(MAX_METADATA_BYTES),
  decks: z.string().max(MAX_METADATA_BYTES),
});
const legacyModels = z.record(z.string(), z.object({ id, type: id }));
const legacyDecks = z.record(z.string(), z.object({ id, name: z.string().max(2048) }));
const modernModel = z.object({ id, config: z.instanceof(Uint8Array) });
const modernDeck = z.object({ id, name: z.string().max(2048) });
type ModelKind = "oghma" | "cloze" | "basic" | "unsupported";

function modernKind(config: Uint8Array): number {
  // Notetype.Config field 1 holds the kind; omitted means a normal note type
  let offset = 0;
  let kind = 0;
  const varint = () => {
    let value = 0;
    for (let shift = 0; shift < 70 && offset < config.length; shift += 7) {
      const byte = config[offset++];
      value += (byte & 127) * 2 ** shift;
      if (byte < 128) return value;
    }
    throw new AnkiPackageError("invalid");
  };
  while (offset < config.length) {
    const key = varint();
    switch (key % 8) {
      case 0: {
        const value = varint();
        if (key === 8) kind = value;
        break;
      }
      case 1: offset += 8; break;
      case 2: {
        const length = varint();
        offset += length;
        break;
      }
      case 5: offset += 4; break;
      default: throw new AnkiPackageError("invalid");
    }
  }
  if (offset > config.length) throw new AnkiPackageError("invalid");
  return kind;
}

function modelKind(modelId: number, kind: number): ModelKind {
  if (modelId === ANKI_MODEL_ID && kind === 0) return "oghma";
  if (kind === 1) return "cloze";
  return kind === 0 ? "basic" : "unsupported";
}

async function readCollection(path: string) {
  const db = new DatabaseSync(path, { readOnly: true, enableDoubleQuotedStringLiterals: false, allowExtension: false });
  try {
    db.exec("PRAGMA trusted_schema = OFF");
    const tables = new Set(db.prepare("PRAGMA main.table_list").all()
      .filter((table) => table.type === "table").map((table) => table.name));
    if (!["col", "notes", "cards"].every((name) => tables.has(name))) throw new AnkiPackageError("invalid");
    const version = db.prepare("SELECT ver FROM col NOT INDEXED LIMIT 1").get()?.ver;
    const models = new Map<number, ModelKind>();
    const decks = new Map<number, string>();
    if (version === 11) {
      const metadata = legacyMetadata.parse(db.prepare("SELECT models, decks FROM col NOT INDEXED LIMIT 1").get());
      for (const model of Object.values(legacyModels.parse(JSON.parse(metadata.models)))) {
        models.set(model.id, modelKind(model.id, model.type));
      }
      for (const deck of Object.values(legacyDecks.parse(JSON.parse(metadata.decks)))) decks.set(deck.id, deck.name);
    } else if (version === 18 && tables.has("notetypes") && tables.has("decks")) {
      for (const row of db.prepare("SELECT id, config FROM notetypes NOT INDEXED").iterate()) {
        const model = modernModel.parse(row);
        models.set(model.id, modelKind(model.id, modernKind(model.config)));
      }
      for (const row of db.prepare("SELECT id, name FROM decks NOT INDEXED").iterate()) {
        const deck = modernDeck.parse(row);
        decks.set(deck.id, deck.name.replaceAll(ANKI_FIELD_SEPARATOR, "::"));
      }
    } else {
      throw new AnkiPackageError("unsupported");
    }

    const notes = new Map<number, z.infer<typeof sourceNote>>();
    for (const row of db.prepare("SELECT id, mid, guid, tags, flds FROM notes NOT INDEXED").iterate()) {
      if (notes.size === MAX_ANKI_CARDS) throw new AnkiPackageError("too_large");
      const note = sourceNote.parse(row);
      if (Buffer.byteLength(note.flds) > MAX_ANKI_CARD_FIELD_BYTES) throw new AnkiPackageError("too_large");
      if (notes.has(note.id)) throw new AnkiPackageError("invalid");
      notes.set(note.id, note);
      if (notes.size % 250 === 0) await scheduler.yield();
    }

    let scanned = 0;
    let inputBytes = 0;
    let skipped = 0;
    let duplicates = 0;
    const cards: AnkiImportCard[] = [];
    const seen = new Set<string>();
    for (const row of db.prepare("SELECT nid, did, ord FROM cards NOT INDEXED").iterate()) {
      if (++scanned > MAX_ANKI_CARDS) throw new AnkiPackageError("too_large");
      if (scanned % 250 === 0) await scheduler.yield();
      const { nid, did, ord } = sourceCard.parse(row);
      const note = notes.get(nid);
      const kind = note && models.get(note.mid);
      const name = decks.get(did);
      if (!note || !kind || name === undefined) throw new AnkiPackageError("invalid");
      const key = `${note.guid}:${ord}`;
      if (seen.has(key)) {
        duplicates++;
        continue;
      }
      seen.add(key);
      inputBytes += Buffer.byteLength(note.flds);
      if (inputBytes > MAX_RENDERED_INPUT_BYTES) throw new AnkiPackageError("too_large");
      const fields = kind === "unsupported" ? null : importAnkiFields(note.flds, kind, ord);
      if (!fields) {
        skipped++;
        continue;
      }
      cards.push({
        ...fields,
        guid: note.guid,
        ordinal: ord,
        tags: ankiTags([`anki::${name}`, ...note.tags.trim().split(/\s+/u)]),
        sourceCardId: kind === "oghma" && ord === 0 ? OGHMA_GUID.exec(note.guid)?.[1] ?? null : null,
      });
    }
    return { cards, skipped, duplicates };
  } finally {
    db.close();
  }
}

export async function importAnkiPackage(bytes: Uint8Array) {
  let data: Uint8Array;
  try {
    data = await readAnkiCollection(bytes);
  } catch (error) {
    if (error instanceof AnkiPackageError) throw error;
    if (error instanceof Error && "code" in error && error.code === "ERR_BUFFER_TOO_LARGE") {
      throw new AnkiPackageError("too_large");
    }
    throw new AnkiPackageError("invalid");
  }
  const header = Buffer.from(data.subarray(0, 100));
  if (header.length !== 100 || header.subarray(0, 16).toString("ascii") !== "SQLite format 3\0") {
    throw new AnkiPackageError("invalid");
  }
  const pageSize = header.readUInt16BE(16) === 1 ? 65_536 : header.readUInt16BE(16);
  if (pageSize < 512 || (pageSize & (pageSize - 1)) !== 0 || data.length % pageSize !== 0) {
    throw new AnkiPackageError("invalid");
  }

  const dir = await mkdtemp(join(tmpdir(), "oghma-anki-"));
  const path = join(dir, "collection.anki2");
  try {
    await writeFile(path, data, { mode: 0o600 });
    try {
      return await readCollection(path);
    } catch (error) {
      if (error instanceof AnkiPackageError) throw error;
      throw new AnkiPackageError("invalid");
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
