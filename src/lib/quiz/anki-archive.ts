import { promisify } from "node:util";
import { constants, crc32, inflateRaw, zstdDecompress } from "node:zlib";

export const MAX_ANKI_COLLECTION_BYTES = 32 * 1024 ** 2;
const MAX_ARCHIVE_CONTENT_BYTES = 128 * 1024 ** 2;
const MAX_ARCHIVE_ENTRIES = 25_000;
const EOCD_BYTES = 22;
const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const utf8 = new TextDecoder("utf-8", { fatal: true });
const inflate = promisify(inflateRaw);

export class AnkiPackageError extends Error {
  constructor(public readonly reason: "invalid" | "too_large" | "unsupported") {
    super({
      invalid: "Invalid Anki package",
      too_large: "Anki package exceeds the size or card limit",
      unsupported: "Export the deck from Anki with support for older versions and try again",
    }[reason]);
  }
}

function invalid(): never {
  throw new AnkiPackageError("invalid");
}

interface ZipEntry {
  method: number;
  flags: number;
  checksum: number;
  compressed: number;
  unpacked: number;
  offset: number;
}

export async function readAnkiCollection(bytes: Uint8Array): Promise<Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (offset: number) => view.getUint16(offset, true);
  const u32 = (offset: number) => view.getUint32(offset, true);
  const end = bytes.length - EOCD_BYTES;
  let footer = end;
  while (footer >= Math.max(0, end - 65_535)) {
    if (u32(footer) === EOCD_SIGNATURE && footer + u16(footer + 20) === end) break;
    footer--;
  }
  if (footer < Math.max(0, end - 65_535) || u16(footer + 4) || u16(footer + 6)) invalid();
  const count = u16(footer + 10);
  const central = u32(footer + 16);
  if (count > MAX_ARCHIVE_ENTRIES) throw new AnkiPackageError("too_large");
  if (count !== u16(footer + 8) || central + u32(footer + 12) !== footer) invalid();

  const entries = new Map<string, ZipEntry>();
  let total = 0;
  let position = central;
  for (let i = 0; i < count; i++) {
    if (position + 46 > footer || u32(position) !== CENTRAL_SIGNATURE) invalid();
    const nameEnd = position + 46 + u16(position + 28);
    const next = nameEnd + u16(position + 30) + u16(position + 32);
    if (next > footer || u16(position + 34)) invalid();
    const name = utf8.decode(bytes.subarray(position + 46, nameEnd));
    // Anki packages are flat: database, manifest and numbered media entries
    if (!name || name === "." || name === ".." || /[/\\:\x00-\x1f]/.test(name) || entries.has(name)) invalid();
    const entry = {
      flags: u16(position + 8),
      method: u16(position + 10),
      checksum: u32(position + 16),
      compressed: u32(position + 20),
      unpacked: u32(position + 24),
      offset: u32(position + 42),
    };
    total += entry.unpacked;
    if (total > MAX_ARCHIVE_CONTENT_BYTES) throw new AnkiPackageError("too_large");
    if (entry.flags & 1 || entry.offset + 30 + entry.compressed > central) invalid();
    entries.set(name, entry);
    position = next;
  }
  if (position !== footer) invalid();

  // modern packages include an anki2 placeholder that asks the reader to upgrade
  const name = ["collection.anki21b", "collection.anki21", "collection.anki2"]
    .find((candidate) => entries.has(candidate));
  const entry = name && entries.get(name);
  if (!entry || !entry.unpacked) invalid();
  if (entry.unpacked > MAX_ANKI_COLLECTION_BYTES) throw new AnkiPackageError("too_large");
  const { offset } = entry;
  if (u32(offset) !== LOCAL_SIGNATURE ||
      u16(offset + 6) !== entry.flags || u16(offset + 8) !== entry.method) invalid();
  const nameEnd = offset + 30 + u16(offset + 26);
  const start = nameEnd + u16(offset + 28);
  if (start + entry.compressed > central ||
      utf8.decode(bytes.subarray(offset + 30, nameEnd)) !== name) invalid();
  const compressed = bytes.subarray(start, start + entry.compressed);
  const data = entry.method === 0 ? compressed : entry.method === 8
    ? await inflate(compressed, { maxOutputLength: entry.unpacked })
    : invalid();
  if (data.length !== entry.unpacked || crc32(data) !== entry.checksum) invalid();

  if (name !== "collection.anki21b") return data;
  if (typeof zstdDecompress !== "function") throw new AnkiPackageError("unsupported");
  return promisify(zstdDecompress)(data, {
    maxOutputLength: MAX_ANKI_COLLECTION_BYTES,
    params: { [constants.ZSTD_d_windowLogMax]: 25 },
  });
}
