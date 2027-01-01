const UNTRUSTED_START = "-----BEGIN UNTRUSTED SOURCE-----";
const UNTRUSTED_END = "-----END UNTRUSTED SOURCE-----";

export function fenceUntrusted(value: string): string {
  const body = value
    .replaceAll(UNTRUSTED_START, "-----")
    .replaceAll(UNTRUSTED_END, "-----");
  return `${UNTRUSTED_START}\n${body}\n${UNTRUSTED_END}`;
}
