import bcrypt from "bcryptjs";
import { setSession, adminHash, adminUser, DUMMY_HASH, audit, TEMP_ADMIN_USER, TEMP_ADMIN_HASH, tempAdminEnabled } from "@/lib/auth";
import { allow } from "@/lib/ratelimit";
import { json, getIp, sameOrigin, safe } from "@/lib/http";

async function POST_(req: Request) {
  const bad = sameOrigin(req); if (bad) return bad;
  if (!tempAdminEnabled() && (!adminUser() || !adminHash())) return json({ error: "Admin is not configured" }, 503);
  if (!(await allow(`admin:ip:${getIp(req)}`, 5, 900))) return json({ error: "Too many attempts. Try again in 15 minutes." }, 429);
  const b = await req.json().catch(() => ({}));
  const typedUser = typeof b.username === "string" ? b.username.trim() : "";
  const typedPass = typeof b.password === "string" && b.password.length <= 200 ? b.password : "";
  // 1) temporary built-in login (testing)   2) the ADMIN_USER / ADMIN_PASSWORD_HASH_B64 variables, if you set them
  const tempOk = tempAdminEnabled() && typedUser === TEMP_ADMIN_USER && await bcrypt.compare(typedPass, TEMP_ADMIN_HASH);
  const envConfigured = !!adminUser() && !!adminHash();
  const userOk = envConfigured && typedUser === adminUser();
  const passOk = envConfigured && await bcrypt.compare(typedPass, userOk ? adminHash() : DUMMY_HASH);
  const ok = tempOk || (userOk && passOk);
  const actor = tempOk ? TEMP_ADMIN_USER : adminUser();
  if (!ok) {
    // Visible only in your Vercel runtime logs (never sent to the browser, no secrets): tells you WHICH part is wrong.
    console.warn("[admin-login] rejected", { tempLoginEnabled: tempAdminEnabled(), usernameMatches: userOk, passwordMatches: passOk, hashLooksValid: /^\$2[aby]\$\d\d\$.{53}$/.test(adminHash()), configuredUserLength: adminUser().length }); await audit("unknown", "admin_login_failed", null, {}, req).catch(() => {}); return json({ error: "Invalid credentials" }, 401); }
  await setSession("os_admin", actor, "admin", 8);
  await audit(actor, "admin_login", null, tempOk ? { temporary_login: true } : {}, req).catch(() => {});
  return json({ ok: true });
}
export const POST = safe(POST_, true);
export const dynamic = "force-dynamic";
