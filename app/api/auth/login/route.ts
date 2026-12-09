import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { randomBytes } from "crypto";
import { sql, USER_COLS, UserRow } from "@/lib/db";
import { setSession, DUMMY_HASH } from "@/lib/auth";
import { allow } from "@/lib/ratelimit";
import { json, getIp, sameOrigin, safe } from "@/lib/http";

async function POST_(req: Request) {
  const bad = sameOrigin(req); if (bad) return bad;
  const b = await req.json().catch(() => ({}));
  if (typeof b.username !== "string" || typeof b.password !== "string" || b.password.length > 200) return json({ error: "Enter username and password" }, 400);
  const username = b.username.trim().toLowerCase();
  if (!(await allow(`login:ip:${getIp(req)}`, 20, 900)) || !(await allow(`login:u:${username}`, 8, 900)))
    return json({ error: "Too many attempts. Try again in 15 minutes." }, 429);

  const [u] = await sql<UserRow[]>`select ${USER_COLS} from users where username = ${username}`;
  const ok = await bcrypt.compare(b.password, u?.password_hash ?? DUMMY_HASH);
  if (!u || !ok) return json({ error: "Invalid username or password" }, 401);
  if (u.status !== "active") return json({ error: "This account is suspended. Please contact support on WhatsApp." }, 403);
  if (u.expires_at <= new Date()) return json({ error: "Your package has expired. Please contact support on WhatsApp to renew." }, 403);

  // device limit: each browser gets a random id; an account may use at most max_devices of them
  const jar = cookies(); const old = jar.get("os_device")?.value;
  const did = old && /^[a-f0-9]{48}$/.test(old) ? old : randomBytes(24).toString("hex");
  const [known] = await sql`select 1 from user_devices where user_id = ${u.id} and device_id = ${did}`;
  if (known) await sql`update user_devices set last_seen = now() where user_id = ${u.id} and device_id = ${did}`;
  else {
    const [{ n }] = await sql`select count(*)::int as n from user_devices where user_id = ${u.id}`;
    if (n >= u.max_devices) return json({ error: `Device limit reached (${u.max_devices}). Please contact support on WhatsApp to reset your devices.`, code: "DEVICE_LIMIT" }, 403);
    await sql`insert into user_devices (user_id, device_id, user_agent, ip) values (${u.id}, ${did}, ${(req.headers.get("user-agent") ?? "").slice(0, 200)}, ${getIp(req)})`;
  }
  jar.set("os_device", did, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 365 * 24 * 3600 });
  await sql`update users set last_login_at = now() where id = ${u.id}`;
  await setSession("os_session", u.id, "client", 24 * 7, did);
  return json({ ok: true, must_change_password: u.must_change_password });
}
export const POST = safe(POST_);
export const dynamic = "force-dynamic";
