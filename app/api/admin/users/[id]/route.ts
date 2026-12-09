import bcrypt from "bcryptjs";
import { sql } from "@/lib/db";
import { requireAdmin, audit } from "@/lib/auth";
import { json, sameOrigin, int, UUID, safe } from "@/lib/http";
import { newPassword } from "@/lib/secrets";

async function PATCH_(req: Request, { params }: { params: { id: string } }) {
  const bad = sameOrigin(req); if (bad) return bad;
  const admin = await requireAdmin(); if (!admin) return json({ error: "Unauthorized" }, 401);
  const id = params.id; if (!UUID.test(id)) return json({ error: "Bad id" }, 400);
  const b = await req.json().catch(() => ({}));
  const done = async (action: string, details: object, extra: object = {}) => { await audit(admin.sub, action, id, details, req); return json({ ok: true, ...extra }); };

  switch (b.action) {
    case "suspend":  await sql`update users set status = 'suspended' where id = ${id}`; return done("suspend_user", {});
    case "activate": await sql`update users set status = 'active' where id = ${id}`;    return done("activate_user", {});
    case "reset_password": {
      const password = newPassword();
      await sql`update users set password_hash = ${await bcrypt.hash(password, 12)}, must_change_password = true where id = ${id}`;
      return done("reset_password", {}, { password });
    }
    case "add_credits": {
      const amount = int(b.amount, -10_000_000, 10_000_000); const reason = typeof b.reason === "string" ? b.reason.trim().slice(0, 200) : "";
      if (!amount) return json({ error: "Enter a non-zero whole number" }, 400);
      if (!reason) return json({ error: "A reason is required" }, 400);
      try { const [r] = await sql`select admin_adjust_credits(${id}::uuid, ${amount}::int, ${reason}::text) as balance`; return done("adjust_credits", { amount, reason }, { balance: r.balance }); }
      catch { return json({ error: "Balance cannot go below zero" }, 400); }
    }
    case "set_daily_limit": {
      const v = int(b.daily_limit, 0, 10_000_000); if (v == null) return json({ error: "Whole number required" }, 400);
      await sql`update users set daily_limit = ${v} where id = ${id}`; return done("set_daily_limit", { daily_limit: v });
    }
    case "extend": {
      const days = int(b.days, 1, 3650); if (!days) return json({ error: "Days must be 1 to 3650" }, 400);
      await sql`update users set expires_at = greatest(expires_at, now()) + (${days}::int * interval '1 day') where id = ${id}`; return done("extend_package", { days });
    }
    case "reset_devices": await sql`delete from user_devices where user_id = ${id}`; return done("reset_devices", {});
    case "set_max_devices": {
      const v = int(b.max_devices, 1, 20); if (!v) return json({ error: "1 to 20" }, 400);
      await sql`update users set max_devices = ${v} where id = ${id}`; return done("set_max_devices", { max_devices: v });
    }
    case "renew": {   // payment received on WhatsApp -> extend, add credits, record the payment (convert trials too)
      const [pkg] = typeof b.package_id === "string" && UUID.test(b.package_id) ? await sql`select * from packages where id = ${b.package_id}` : [];
      if (!pkg) return json({ error: "Choose a package" }, 400);
      const amount = int(b.amount_pkr, 0, 100_000_000); const method = ["jazzcash", "easypaisa", "bank", "cash", "other"].includes(b.method) ? b.method : null;
      const days = b.days === "" || b.days == null ? pkg.duration_days : int(b.days, 1, 3650); const credits = b.credits === "" || b.credits == null ? pkg.total_credits : int(b.credits, 0, 10_000_000);
      if (amount == null || !method || days == null || credits == null) return json({ error: "Amount, method, days and credits must be valid" }, 400);
      const ref = typeof b.reference === "string" ? b.reference.trim().slice(0, 100) : null;
      const bal = await sql.begin(async (tx) => {
        const [u] = await tx`update users set package_id = ${pkg.id}, expires_at = greatest(expires_at, now()) + (${days}::int * interval '1 day'),
          credits_balance = credits_balance + ${credits}, daily_limit = ${pkg.daily_limit}, max_devices = ${pkg.max_devices}, is_trial = false, status = 'active'
          where id = ${id} returning credits_balance`;
        await tx`insert into credit_logs (user_id, delta, balance_after, kind, reason) values (${id}, ${credits}, ${u.credits_balance}, 'grant', ${"renewal: " + pkg.name})`;
        await tx`insert into payments (user_id, amount_pkr, method, reference, package_id) values (${id}, ${amount}, ${method}, ${ref}, ${pkg.id})`;
        return u.credits_balance;
      });
      return done("renew", { package: pkg.name, amount, method, days, credits, reference: ref }, { balance: bal });
    }
    default: return json({ error: "Unknown action" }, 400);
  }
}
export const PATCH = safe(PATCH_, true);
export const dynamic = "force-dynamic";
