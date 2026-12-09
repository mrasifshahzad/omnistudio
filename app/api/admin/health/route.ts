import { sql } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { json, safe } from "@/lib/http";

const TABLES = ["users", "packages", "credit_logs", "admin_audit", "settings", "user_devices", "payments", "model_costs", "generations"];
const FUNCS = ["pk_today", "consume_credits", "refund_credits", "admin_adjust_credits", "fail_generation"];

/** Setup check for the admin panel: which settings are missing and whether the database is ready. Never returns secrets. */
async function GET_() {
  if (!(await requireAdmin())) return json({ error: "Unauthorized" }, 401);
  const env = {
    DATABASE_URL: !!process.env.DATABASE_URL, SESSION_SECRET: (process.env.SESSION_SECRET ?? "").length >= 32,
    UPSTASH_REDIS_REST_URL: !!process.env.UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN: !!process.env.UPSTASH_REDIS_REST_TOKEN,
  };
  let db: { ok: boolean; error?: string; missing_tables?: string[]; missing_functions?: string[] } = { ok: false };
  if (!env.DATABASE_URL) db = { ok: false, error: "DATABASE_URL is not set in Vercel" };
  else try {
    await sql`select 1`;
    const t = (await sql`select table_name from information_schema.tables where table_schema = 'public'`).map((r) => r.table_name);
    const f = (await sql`select proname from pg_proc`).map((r) => r.proname);
    const missing_tables = TABLES.filter((x) => !t.includes(x)), missing_functions = FUNCS.filter((x) => !f.includes(x));
    db = { ok: !missing_tables.length && !missing_functions.length, missing_tables, missing_functions,
      error: missing_tables.length || missing_functions.length ? "The database is reachable but sql/schema.sql has not been fully run" : undefined };
  } catch (e) { db = { ok: false, error: (e instanceof Error ? e.message : String(e)).slice(0, 250) }; }
  return json({ env, db });
}
export const GET = safe(GET_, true);
export const dynamic = "force-dynamic";
