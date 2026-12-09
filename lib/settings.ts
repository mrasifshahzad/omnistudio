import { sql } from "./db";
export async function getSettings(): Promise<Record<string, string>> {
  const rows = await sql`select key, value from settings`;
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}
