import { sql } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { json, safe } from "@/lib/http";

const cell = (v: unknown) => {
  let s = v == null ? "" : v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@]/.test(s)) s = "'" + s;                       // stops spreadsheet formula injection
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

async function GET_(req: Request) {
  if (!(await requireAdmin())) return json({ error: "Unauthorized" }, 401);
  const type = new URL(req.url).searchParams.get("type");
  const rows = type === "payments" ? await sql`select p.paid_at, u.display_name, u.username, p.amount_pkr, p.method, p.reference, p.note from payments p join users u on u.id = p.user_id order by p.paid_at desc`
    : type === "generations" ? await sql`select g.created_at, u.username, g.model, g.kind, g.count, g.failed, g.credits_charged, g.unit_cost_usd::float as unit_cost_usd from generations g join users u on u.id = g.user_id order by g.created_at desc limit 50000`
    : type === "users" ? await sql`select display_name, username, whatsapp, status, is_trial, credits_balance, daily_limit, max_devices, starts_at, expires_at, last_login_at, notes from users order by created_at desc`
    : null;
  if (!rows) return json({ error: "type must be payments, generations or users" }, 400);
  const head = rows.length ? Object.keys(rows[0]) : [];
  const csv = [head.join(","), ...rows.map((r) => head.map((h) => cell(r[h])).join(","))].join("\r\n");
  return new Response("\ufeff" + csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="omnistudio-${type}.csv"`, "Cache-Control": "no-store" } });
}
export const GET = safe(GET_, true);
export const dynamic = "force-dynamic";
