import { sql } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { json, int, safe } from "@/lib/http";
import { getSettings } from "@/lib/settings";

/** API cost vs revenue. Cost = estimated provider price per item x items that did not fail. Revenue = payments recorded in the period. */
async function GET_(req: Request) {
  if (!(await requireAdmin())) return json({ error: "Unauthorized" }, 401);
  const days = int(new URL(req.url).searchParams.get("days"), 1, 365) ?? 30;
  const fx = Number((await getSettings()).usd_pkr) || 280;
  const since = sql`now() - (${days}::int * interval '1 day')`;
  const [rev] = await sql`select coalesce(sum(amount_pkr), 0)::int as pkr, count(*)::int as n from payments where paid_at >= ${since}`;
  const [gen] = await sql`select coalesce(sum(count), 0)::int as items, coalesce(sum(failed), 0)::int as failed, coalesce(sum((count - failed) * unit_cost_usd), 0)::float as usd from generations where created_at >= ${since}`;
  const [cr] = await sql`select coalesce(sum(delta) filter (where kind = 'grant'), 0)::int as sold, coalesce(sum(-delta) filter (where kind in ('consume','refund')), 0)::int as used from credit_logs where created_at >= ${since}`;
  const models = await sql`select model, kind, sum(count)::int as items, sum(failed)::int as failed, sum((count - failed) * unit_cost_usd)::float as usd from generations where created_at >= ${since} group by 1, 2 order by usd desc`;
  const clients = await sql`select u.id, u.display_name, u.username, coalesce(p.rev, 0)::int as revenue, coalesce(g.usd, 0)::float as usd, coalesce(g.items, 0)::int as items
    from users u left join (select user_id, sum(amount_pkr) as rev from payments where paid_at >= ${since} group by 1) p on p.user_id = u.id
    left join (select user_id, sum((count - failed) * unit_cost_usd) as usd, sum(count) as items from generations where created_at >= ${since} group by 1) g on g.user_id = u.id
    where p.rev is not null or g.usd is not null`;
  const daily = await sql`select (created_at at time zone 'Asia/Karachi')::date::text as day, sum(-delta)::int as credits from credit_logs where kind in ('consume','refund') and created_at >= ${since} group by 1 order by 1`;
  const costPkr = Math.round(gen.usd * fx), profit = rev.pkr - costPkr;
  return json({ days, fx, revenue_pkr: rev.pkr, payments: rev.n, cost_usd: gen.usd, cost_pkr: costPkr, profit_pkr: profit,
    margin_pct: rev.pkr > 0 ? Math.round((profit / rev.pkr) * 1000) / 10 : null, items: gen.items, failed: gen.failed, credits_sold: cr.sold, credits_used: cr.used, daily,
    models: models.map((m) => ({ ...m, cost_pkr: Math.round(m.usd * fx) })),
    clients: clients.map((c) => ({ ...c, cost_pkr: Math.round(c.usd * fx), profit_pkr: c.revenue - Math.round(c.usd * fx) })).sort((a, b) => a.profit_pkr - b.profit_pkr).slice(0, 30) });
}
export const GET = safe(GET_, true);
export const dynamic = "force-dynamic";
