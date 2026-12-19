// bytes that are not UTF-8 are almost always Windows-1252 from an older editor.
// lossy UTF-8 turned their accents into U+FFFD for good. this mapping gives
// every byte its own character, so the words survive and nothing is dropped
export function decodeTextFile(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

export function sanitizePostgresText(value: string): string {
  // PostgreSQL text cannot store NUL bytes even though JavaScript strings can.
  return value.replace(/\u0000/g, "");
}
