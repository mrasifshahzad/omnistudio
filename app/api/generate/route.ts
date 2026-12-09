import { sql, publicState, UserRow, USER_COLS } from "@/lib/db";
import { requireClient } from "@/lib/auth";
import { json, sameOrigin, int, safe } from "@/lib/http";
import { getSettings } from "@/lib/settings";

const JOB_COST = 10;   // credits per generated video/image. The server decides the price, never the browser.
const MSG: Record<string, string> = {
  DAILY_LIMIT: "Daily credit limit reached. It resets at 12:00 AM Pakistan time.",
  NO_CREDITS: "Not enough credits left. Contact support on WhatsApp to top up.",
  EXPIRED: "Your package has expired. Contact support on WhatsApp to renew.",
  SUSPENDED: "This account is suspended. Contact support on WhatsApp.",
  NOT_FOUND: "Account not found.",
};

/** Call BEFORE starting any generation. Checks limits and deducts credits in one atomic step. */
async function POST_(req: Request) {
  const bad = sameOrigin(req); if (bad) return bad;
  const u = await requireClient(); if (!u) return json({ error: "Please sign in again", code: "AUTH" }, 401);
  if (u.must_change_password) return json({ error: "Change your password first", code: "MUST_CHANGE_PASSWORD" }, 403);

  const b = await req.json().catch(() => ({}));
  const count = int(b.count, 1, 100); if (!count) return json({ error: "count must be 1 to 100" }, 400);
  const kind = typeof b.kind === "string" ? b.kind.slice(0, 40) : "generation";
  const st = await getSettings();
  if (st.maintenance === "on") return json({ error: st.maintenance_message, code: "MAINTENANCE" }, 503);
  const [m] = await sql`select kind, cost_usd::float as cost, active from model_costs where model = ${typeof b.model === "string" ? b.model : ""}`;
  if (!m) return json({ error: "Unknown model", code: "BAD_MODEL" }, 400);
  if (!m.active) return json({ error: "This model is temporarily unavailable. Please choose another.", code: "MODEL_DISABLED" }, 403);

  const [pkg] = u.package_id ? await sql`select bulk_limit from packages where id = ${u.package_id}` : [];
  const bulkMax = pkg?.bulk_limit ?? 10;   // trials: 10 at a time
  if (count > bulkMax) return json({ error: `Your account allows ${bulkMax} prompts at a time.`, code: "BULK_LIMIT" }, 400);

  const r = await sql.begin(async (tx) => {
    const [x] = await tx`select * from consume_credits(${u.id}::uuid, ${count * JOB_COST}::int, ${"generation:" + kind}::text, ${null}::text)`;
    if (x.o_ok) { const [g] = await tx`insert into generations (user_id, model, kind, count, credits_charged, unit_cost_usd) values (${u.id}, ${b.model}, ${m.kind}, ${count}, ${count * JOB_COST}, ${m.cost}) returning id`; x.gen = g.id; }
    return x;
  });
  if (!r.o_ok) return json({ error: MSG[r.o_code] ?? "Request refused", code: r.o_code, daily_left: r.o_daily_left, balance: r.o_balance }, r.o_code === "DAILY_LIMIT" || r.o_code === "NO_CREDITS" ? 402 : 403);

  const [fresh] = await sql<UserRow[]>`select ${USER_COLS} from users where id = ${u.id}`;
  return json({ ok: true, generation_id: r.gen, charged: count * JOB_COST, ...publicState(fresh) });
}
export const POST = safe(POST_);
export const dynamic = "force-dynamic";
