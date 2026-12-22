// resolve against a placeholder origin so the URL parser, not a regex, decides
// what leaves the site (browsers read "/\host" as "//host", for example)
const SAME_ORIGIN_PROBE = "https://same-origin.invalid";

export function isSameOriginUrl(url: string): boolean {
  try {
    return new URL(url, `${SAME_ORIGIN_PROBE}/`).origin === SAME_ORIGIN_PROBE;
  } catch {
    return false;
  }
}
