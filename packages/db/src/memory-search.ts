/** Match a literal substring with PostgreSQL ILIKE's default backslash escape. */
export function memorySubstringPattern(text: string): string {
  return `%${text.replace(/[\\%_]/gu, '\\$&')}%`;
}
