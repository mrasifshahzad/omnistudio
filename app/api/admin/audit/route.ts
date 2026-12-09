import { sql } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { json, safe } from "@/lib/http";

async function GET_(req: Request) {
  if (!(await requireAdmin())) return json({ error: "Unauthorized" }, 401);
  const type = new URL(req.url).searchParams.get("type");
  if (type === "credits") return json({ rows: await sql`select c.id, c.created_at, u.username, u.display_name, c.kind, c.delta, c.balance_after, c.reason from credit_logs c join users u on u.id = c.user_id order by c.id desc limit 100` });
  return json({ rows: await sql`select a.id, a.created_at, a.actor, a.action, a.details, a.ip, u.username from admin_audit a left join users u on u.id = a.target_user order by a.id desc limit 100` });
}
export const GET = safe(GET_, true);
export const dynamic = "force-dynamic";
