import bcrypt from "bcryptjs";
import { sql } from "@/lib/db";
import { requireAdmin, audit } from "@/lib/auth";
import { json, sameOrigin, int, UUID, safe } from "@/lib/http";
import { newPassword, newUsername } from "@/lib/secrets";

async function GET_() {
  if (!(await requireAdmin())) return json({ error: "Unauthorized" }, 401);
  const rows = await sql`
    select u.id, u.username, u.display_name, u.whatsapp, u.notes, u.status, u.credits_balance, u.daily_limit,
           case when u.usage_date = pk_today() then u.daily_used else 0 end as used_today,
           u.starts_at, u.expires_at, u.last_login_at, u.must_change_password, u.max_devices, u.is_trial, (select count(*)::int from user_devices d where d.user_id = u.id) as devices, p.name as package
      from users u left join packages p on p.id = u.package_id order by u.created_at desc limit 500`;
  return json({ users: rows });
}

async function POST_(req: Request) {
  const bad = sameOrigin(req); if (bad) return bad;
  const admin = await requireAdmin(); if (!admin) return json({ error: "Unauthorized" }, 401);
  const b = await req.json().catch(() => ({}));
  const name = typeof b.display_name === "string" ? b.display_name.trim().slice(0, 80) : "";
  if (!name) return json({ error: "Client name is required" }, 400);
  if (typeof b.package_id !== "string" || !UUID.test(b.package_id)) return json({ error: "Choose a package" }, 400);
  const [pkg] = await sql`select * from packages where id = ${b.package_id} and active`;
  if (!pkg) return json({ error: "Package not found" }, 404);

  const days = b.duration_days === "" || b.duration_days == null ? pkg.duration_days : int(b.duration_days, 1, 3650);
  const credits = b.credits === "" || b.credits == null ? pkg.total_credits : int(b.credits, 0, 10_000_000);
  const daily = b.daily_limit === "" || b.daily_limit == null ? pkg.daily_limit : int(b.daily_limit, 0, 10_000_000);
  if (days == null || credits == null || daily == null) return json({ error: "Days, credits and daily limit must be whole numbers" }, 400);

  const password = newPassword(), hash = await bcrypt.hash(password, 12);
  const whatsapp = typeof b.whatsapp === "string" ? b.whatsapp.trim().slice(0, 30) : null;
  const notes = typeof b.notes === "string" ? b.notes.trim().slice(0, 500) : null;

  for (let tries = 0; tries < 5; tries++) {
    const username = newUsername();
    try {
      const user = await sql.begin(async (tx) => {
        const [u] = await tx`insert into users (username, password_hash, display_name, whatsapp, notes, package_id, credits_balance, daily_limit, max_devices, expires_at)
          values (${username}, ${hash}, ${name}, ${whatsapp}, ${notes}, ${pkg.id}, ${credits}, ${daily}, ${pkg.max_devices}, now() + (${days}::int * interval '1 day'))
          returning id, username, expires_at`;
        await tx`insert into credit_logs (user_id, delta, balance_after, kind, reason) values (${u.id}, ${credits}, ${credits}, 'grant', ${"initial package: " + pkg.name})`;
        return u;
      });
      await audit(admin.sub, "create_user", user.id, { username, package: pkg.name, credits, daily, days }, req);
      return json({ user: { ...user, display_name: name, whatsapp }, credentials: { username, password }, package: { name: pkg.name }, daily, credits });
    } catch (e) { if ((e as { code?: string }).code !== "23505") throw e; }   // username collision: retry with a new one
  }
  return json({ error: "Could not generate a unique username, try again" }, 500);
}
export const GET = safe(GET_, true);
export const POST = safe(POST_, true);
export const dynamic = "force-dynamic";
