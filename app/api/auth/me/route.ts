import { requireClient } from "@/lib/auth";
import { publicState } from "@/lib/db";
import { sql } from "@/lib/db";
import { json, safe } from "@/lib/http";
import { getSettings } from "@/lib/settings";

async function GET_() {
  const u = await requireClient();
  if (!u) return json({ error: "Not signed in" }, 401);
  if (u.status !== "active") return json({ error: "Account suspended", code: "SUSPENDED" }, 403);
  if (u.expires_at <= new Date()) return json({ error: "Package expired", code: "EXPIRED" }, 403);
  const [p] = u.package_id ? await sql`select name, bulk_limit from packages where id = ${u.package_id}` : [];
  const st = await getSettings();
  return json({ ...publicState(u), package: p?.name ?? (u.is_trial ? "Free trial" : "Custom"), bulk_limit: p?.bulk_limit ?? 10, maintenance: { on: st.maintenance === "on", message: st.maintenance_message } });
}
export const GET = safe(GET_);
export const dynamic = "force-dynamic";
