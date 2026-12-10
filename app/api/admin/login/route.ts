import { setSession, audit } from "@/lib/auth";
import { allow } from "@/lib/ratelimit";
import { json, getIp, sameOrigin, safe } from "@/lib/http";

async function POST_(req: Request) {
  const bad = sameOrigin(req); if (bad) return bad;
  
  const validUser = process.env.ADMIN_USERNAME;
  const validPass = process.env.ADMIN_PASSWORD;

  if (!validUser || !validPass) {
    return json({ error: "Admin is not configured" }, 503);
  }

  if (!(await allow(`admin:ip:${getIp(req)}`, 5, 900))) {
    return json({ error: "Too many attempts. Try again in 15 minutes." }, 429);
  }

  const b = await req.json().catch(() => ({}));
  const typedUser = typeof b.username === "string" ? b.username.trim() : "";
  const typedPass = typeof b.password === "string" ? b.password : "";

  if (typedUser !== validUser || typedPass !== validPass) {
    await audit("unknown", "admin_login_failed", null, {}, req).catch(() => {});
    return json({ error: "Invalid credentials" }, 401);
  }

  await setSession("os_admin", validUser, "admin", 8);
  await audit(validUser, "admin_login", null, {}, req).catch(() => {});
  return json({ ok: true });
}

export const POST = safe(POST_, true);
export const dynamic = "force-dynamic";
