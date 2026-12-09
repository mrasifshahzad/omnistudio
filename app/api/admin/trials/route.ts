import bcrypt from "bcryptjs";
import { sql } from "@/lib/db";
import { requireAdmin, audit } from "@/lib/auth";
import { json, sameOrigin, int, safe } from "@/lib/http";
import { getSettings } from "@/lib/settings";
import { newPassword, newUsername } from "@/lib/secrets";

/** Creates 1 to 20 trial accounts at once (defaults come from Admin > Settings). */
async function POST_(req: Request) {
  const bad = sameOrigin(req); if (bad) return bad;
  const admin = await requireAdmin(); if (!admin) return json({ error: "Unauthorized" }, 401);
  const b = await req.json().catch(() => ({}));
  const count = int(b.count ?? 1, 1, 20); if (!count) return json({ error: "Count must be 1 to 20" }, 400);
  const st = await getSettings();
  const credits = Number(st.trial_credits), daily = Number(st.trial_daily), hours = Number(st.trial_hours);
  const name = typeof b.display_name === "string" && b.display_name.trim() ? b.display_name.trim().slice(0, 60) : "Trial";
  const whatsapp = typeof b.whatsapp === "string" ? b.whatsapp.trim().slice(0, 30) : null;
  const out: { username: string; password: string; display_name: string; whatsapp: string | null; expires_at: string }[] = [];
  for (let i = 0; i < count; i++) {
    const password = newPassword(), hash = await bcrypt.hash(password, 10);
    for (let t = 0; t < 5; t++) {
      const username = newUsername("trial");
      try {
        const u = await sql.begin(async (tx) => {
          const [r] = await tx`insert into users (username, password_hash, display_name, whatsapp, is_trial, credits_balance, daily_limit, max_devices, expires_at)
            values (${username}, ${hash}, ${count > 1 ? `${name} ${i + 1}` : name}, ${whatsapp}, true, ${credits}, ${daily}, 1, now() + (${hours}::int * interval '1 hour')) returning id, expires_at`;
          await tx`insert into credit_logs (user_id, delta, balance_after, kind, reason) values (${r.id}, ${credits}, ${credits}, 'grant', 'trial')`;
          return r;
        });
        out.push({ username, password, display_name: count > 1 ? `${name} ${i + 1}` : name, whatsapp, expires_at: u.expires_at }); break;
      } catch (e) { if ((e as { code?: string }).code !== "23505") throw e; }
    }
  }
  await audit(admin.sub, "create_trials", null, { count, credits, daily, hours }, req);
  return json({ trials: out, credits, daily, hours });
}
export const POST = safe(POST_, true);
export const dynamic = "force-dynamic";
