// backslash is postgres's default LIKE escape, so it is escaped too or a trailing one eats the closing %
export function likeContains(query: string): string {
  return `%${query.replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
}
