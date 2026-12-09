import { sql } from "@/lib/db";
import { requireAdmin, audit } from "@/lib/auth";
import { json, sameOrigin, int, safe } from "@/lib/http";
import { getSettings } from "@/lib/settings";

async function GET_() {
  if (!(await requireAdmin())) return json({ error: "Unauthorized" }, 401);
  return json({ settings: await getSettings(), models: await sql`select model, kind, cost_usd::float as cost_usd, active from model_costs order by kind, model` });
}

const RULES: Record<string, (v: unknown) => string | null> = {
  usd_pkr: (v) => { const n = Number(v); return n >= 50 && n <= 2000 ? String(n) : null; },
  maintenance: (v) => (v === "on" || v === "off" ? v : null),
  maintenance_message: (v) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 200) : null),
  alert_days: (v) => { const n = int(v, 1, 30); return n ? String(n) : null; },
  trial_credits: (v) => { const n = int(v, 0, 100000); return n == null ? null : String(n); },
  trial_daily: (v) => { const n = int(v, 0, 100000); return n == null ? null : String(n); },
  trial_hours: (v) => { const n = int(v, 1, 720); return n ? String(n) : null; },
};

async function PATCH_(req: Request) {
  const bad = sameOrigin(req); if (bad) return bad;
  const admin = await requireAdmin(); if (!admin) return json({ error: "Unauthorized" }, 401);
  const b = await req.json().catch(() => ({}));
  if (b.settings && typeof b.settings === "object") {
    for (const [k, v] of Object.entries(b.settings)) {
      const ok = RULES[k]?.(v); if (ok == null) return json({ error: `Invalid value for ${k}` }, 400);
      await sql`insert into settings (key, value) values (${k}, ${ok}) on conflict (key) do update set value = excluded.value`;
      await audit(admin.sub, "setting_changed", null, { key: k, value: ok }, req);
    }
  }
  if (b.model && typeof b.model.model === "string") {
    const cost = Number(b.model.cost_usd); if (!(cost >= 0 && cost <= 1000)) return json({ error: "Cost must be 0 to 1000" }, 400);
    const kind = b.model.kind === "image" ? "image" : "video";
    await sql`insert into model_costs (model, kind, cost_usd, active) values (${b.model.model.slice(0, 60)}, ${kind}, ${cost}, ${!!b.model.active})
      on conflict (model) do update set cost_usd = excluded.cost_usd, active = excluded.active`;
    await audit(admin.sub, "model_changed", null, { model: b.model.model, cost, active: !!b.model.active }, req);
  }
  return json({ ok: true });
}
export const GET = safe(GET_, true);
export const PATCH = safe(PATCH_, true);
export const dynamic = "force-dynamic";
