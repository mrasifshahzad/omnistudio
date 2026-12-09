import { sql } from "@/lib/db";
import { requireAdmin, audit } from "@/lib/auth";
import { json, sameOrigin, int, UUID, safe } from "@/lib/http";

const METHODS = ["jazzcash", "easypaisa", "bank", "cash", "other"];

async function GET_() {
  if (!(await requireAdmin())) return json({ error: "Unauthorized" }, 401);
  const rows = await sql`select p.id, p.paid_at, p.amount_pkr, p.method, p.reference, p.note, u.display_name, u.username, k.name as package
    from payments p join users u on u.id = p.user_id left join packages k on k.id = p.package_id order by p.paid_at desc limit 300`;
  const [t] = await sql`select coalesce(sum(amount_pkr) filter (where (paid_at at time zone 'Asia/Karachi')::date = pk_today()), 0)::int as today,
    coalesce(sum(amount_pkr) filter (where date_trunc('month', paid_at at time zone 'Asia/Karachi') = date_trunc('month', now() at time zone 'Asia/Karachi')), 0)::int as month,
    coalesce(sum(amount_pkr), 0)::int as total from payments`;
  return json({ payments: rows, totals: t });
}

/** Record a payment without renewing (renewals record theirs automatically). */
async function POST_(req: Request) {
  const bad = sameOrigin(req); if (bad) return bad;
  const admin = await requireAdmin(); if (!admin) return json({ error: "Unauthorized" }, 401);
  const b = await req.json().catch(() => ({}));
  const amount = int(b.amount_pkr, 1, 100_000_000);
  if (typeof b.user_id !== "string" || !UUID.test(b.user_id) || !amount || !METHODS.includes(b.method)) return json({ error: "Choose a client, a method and a valid amount" }, 400);
  const paid = b.paid_at ? new Date(b.paid_at) : new Date(); if (isNaN(+paid)) return json({ error: "Bad date" }, 400);
  const ref = typeof b.reference === "string" ? b.reference.trim().slice(0, 100) : null, note = typeof b.note === "string" ? b.note.trim().slice(0, 300) : null;
  try { await sql`insert into payments (user_id, amount_pkr, method, reference, note, paid_at) values (${b.user_id}, ${amount}, ${b.method}, ${ref}, ${note}, ${paid})`; }
  catch { return json({ error: "Client not found" }, 404); }
  await audit(admin.sub, "record_payment", b.user_id, { amount, method: b.method, reference: ref }, req);
  return json({ ok: true });
}
export const GET = safe(GET_, true);
export const POST = safe(POST_, true);
export const dynamic = "force-dynamic";
