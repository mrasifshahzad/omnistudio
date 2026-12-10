import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { randomBytes } from "crypto";
import { sql, USER_COLS, UserRow } from "@/lib/db";
import { setSession, DUMMY_HASH } from "@/lib/auth";
import { allow } from "@/lib/ratelimit";
import { json, getIp, sameOrigin, safe } from "@/lib/http";

async function POST_(req: Request) {
  const bad = sameOrigin(req);
  if (bad) return bad;

  const b = await req.json().catch(() => ({}));
  if (typeof b.username !== "string" || typeof b.password !== "string" || b.password.length > 200) {
    return json({ error: "Enter username and password" }, 400);
  }

  const username = b.username.trim().toLowerCase();
  const ip = getIp(req);

  const [ipAllowed, userAllowed, users] = await Promise.all([
    allow(`login:ip:${ip}`, 20, 900),
    allow(`login:u:${username}`, 8, 900),
    sql<UserRow[]>`select ${USER_COLS} from users where username = ${username}`
  ]);

  if (!ipAllowed || !userAllowed) {
    return json({ error: "Too many attempts. Try again in 15 minutes." }, 429);
  }

  const [u] = users;
  const ok = await bcrypt.compare(b.password, u?.password_hash ?? DUMMY_HASH);
  if (!u || !ok) return json({ error: "Invalid username or password" }, 401);
  if (u.status !== "active") return json({ error: "This account is suspended. Please contact support on WhatsApp." }, 403);
  if (u.expires_at <= new Date()) return json({ error: "Your package has expired. Please contact support on WhatsApp to renew." }, 403);

  const jar = cookies();
  const old = jar.get("os_device")?.value;
  const did = old && /^[a-f0-9]{48}$/.test(old) ? old : randomBytes(24).toString("hex");

  const devices = await sql<{ device_id: string }[]>`
    select device_id from user_devices where user_id = ${u.id}
  `;

  const known = devices.some((d) => d.device_id === did);

  if (!known && devices.length >= u.max_devices) {
    return json(
      { error: `Device limit reached (${u.max_devices}). Please contact support on WhatsApp to reset your devices.`, code: "DEVICE_LIMIT" },
      403
    );
  }

  const ua = (req.headers.get("user-agent") ?? "").slice(0, 200);
  await Promise.all([
    known
      ? sql`update user_devices set last_seen = now() where user_id = ${u.id} and device_id = ${did}`
      : sql`insert into user_devices (user_id, device_id, user_agent, ip) values (${u.id}, ${did}, ${ua}, ${ip})`,
    sql`update users set last_login_at = now() where id = ${u.id}`,
    setSession("os_session", u.id, "client", 24 * 7, did)
  ]);

  jar.set("os_device", did, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 365 * 24 * 3600
  });

  return json({ ok: true, must_change_password: u.must_change_password });
}

export const POST = safe(POST_);
export const dynamic = "force-dynamic";
