import { sql } from "@/lib/db";
import { requireAdmin, audit } from "@/lib/auth";
import { json, sameOrigin, int, safe } from "@/lib/http";

async function GET_() {
  if (!(await requireAdmin())) return json({ error: "Unauthorized" }, 401);
  return json({ packages: await sql`select * from packages order by price_pkr` });
}
async function POST_(req: Request) {
  const bad = sameOrigin(req); if (bad) return bad;
  const admin = await requireAdmin(); if (!admin) return json({ error: "Unauthorized" }, 401);
  const b = await req.json().catch(() => ({}));
  const name = typeof b.name === "string" ? b.name.trim().slice(0, 40) : "";
  const v = { price: int(b.price_pkr, 0, 100_000_000), total: int(b.total_credits, 0, 100_000_000), daily: int(b.daily_limit, 0, 100_000_000), days: int(b.duration_days, 1, 3650), bulk: int(b.bulk_limit, 1, 100), dev: int(b.max_devices ?? 1, 1, 20) };
  if (!name || Object.values(v).some((x) => x == null)) return json({ error: "Fill every field with valid whole numbers (bulk limit 1 to 100)" }, 400);
  try {
    const [p] = await sql`insert into packages (name, price_pkr, total_credits, daily_limit, duration_days, bulk_limit, max_devices) values (${name}, ${v.price}, ${v.total}, ${v.daily}, ${v.days}, ${v.bulk}, ${v.dev}) returning *`;
    await audit(admin.sub, "create_package", null, { name }, req); return json({ package: p });
  } catch { return json({ error: "A package with this name already exists" }, 409); }
}
export const GET = safe(GET_, true);
export const POST = safe(POST_, true);
export const dynamic = "force-dynamic";
