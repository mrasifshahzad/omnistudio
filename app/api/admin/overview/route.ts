import { sql } from "@/lib/db";
import { requireAdmin, tempAdminEnabled } from "@/lib/auth";
import { json, safe } from "@/lib/http";
import { getSettings } from "@/lib/settings";

/** Dashboard numbers + renewal alerts. */
async function GET_() {
  if (!(await requireAdmin())) return json({ error: "Unauthorized" }, 401);
  const st = await getSettings(); const days = Number(st.alert_days) || 3;
  const cols = sql`id, display_name, username, whatsapp, expires_at, credits_balance, is_trial`;
  const [expiring, expired, low] = await Promise.all([
    sql`select ${cols} from users where status = 'active' and expires_at > now() and expires_at <= now() + (${days}::int * interval '1 day') order by expires_at`,
    sql`select ${cols} from users where expires_at <= now() and expires_at > now() - interval '14 days' order by expires_at desc`,
    sql`select ${cols} from users where status = 'active' and expires_at > now() and credits_balance < 50 and not is_trial order by credits_balance`,
  ]);
  const [k] = await sql`select
    (select count(*)::int from users where status = 'active' and expires_at > now() and not is_trial) as active_clients,
    (select count(*)::int from users where status = 'active' and expires_at > now() and is_trial) as active_trials,
    (select coalesce(sum(-delta), 0)::int from credit_logs where kind in ('consume','refund') and (created_at at time zone 'Asia/Karachi')::date = pk_today()) as credits_today`;
  return json({ kpis: k, alerts: { expiring, expired, low }, alert_days: days, maintenance: st.maintenance === "on", temp_admin: tempAdminEnabled() });
}
export const GET = safe(GET_, true);
export const dynamic = "force-dynamic";
