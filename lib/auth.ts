import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import bcrypt from "bcryptjs";
import { sql, USER_COLS, UserRow } from "./db";
import { getIp } from "./http";

export type CookieName = "os_session" | "os_admin";
import { createHash } from "crypto";
// Uses SESSION_SECRET when it is set (32+ characters). Otherwise a secret is derived from DATABASE_URL (private, server-only), so sessions work
// without extra variables. Set a real SESSION_SECRET before launch.
const key = () => {
  const s = process.env.SESSION_SECRET ?? "";
  if (s.length >= 32) return new TextEncoder().encode(s);
  const d = process.env.DATABASE_URL ?? "";
  if (d.length >= 16) return new TextEncoder().encode(createHash("sha256").update("omnistudio-session:" + d).digest("hex"));
  throw new Error("Set SESSION_SECRET (32+ characters) or DATABASE_URL in Vercel");
};

export async function setSession(name: CookieName, sub: string, role: "client" | "admin", hours: number, did?: string) {
  const token = await new SignJWT({ role, did }).setProtectedHeader({ alg: "HS256" }).setSubject(sub).setIssuedAt().setExpirationTime(`${hours}h`).sign(key());
  cookies().set(name, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: hours * 3600 });
}
export const clearSession = (name: CookieName) => cookies().set(name, "", { httpOnly: true, path: "/", maxAge: 0 });

async function read(name: CookieName) {
  const t = cookies().get(name)?.value; if (!t) return null;
  try { const { payload } = await jwtVerify(t, key()); return { sub: String(payload.sub), role: String(payload.role), did: payload.did ? String(payload.did) : "" }; } catch { return null; }
}

/** Current client, re-read from the database every request so suspensions apply immediately. */
export async function requireClient(): Promise<UserRow | null> {
  const s = await read("os_session"); if (!s || s.role !== "client" || !s.did) return null;
  // the session only works while this device is still registered: "Reset devices" in the admin panel logs it out immediately
  const [u] = await sql<UserRow[]>`select ${USER_COLS} from users where id = ${s.sub}
    and exists (select 1 from user_devices d where d.user_id = users.id and d.device_id = ${s.did})`;
  return u ?? null;
}
export async function requireAdmin() { const s = await read("os_admin"); return s && s.role === "admin" ? s : null; }

export const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);   // keeps timing equal when the username does not exist
/** Tolerant on purpose: accepts the base64 value, a raw $2a$ bcrypt hash, stray quotes and trailing spaces/newlines. */
export const adminHash = () => {
  const v = (process.env.ADMIN_PASSWORD_HASH_B64 ?? "").trim().replace(/^["']+|["']+$/g, "").trim();
  return /^\$2[aby]\$/.test(v) ? v : Buffer.from(v, "base64").toString().trim();
};
export const adminUser = () => (process.env.ADMIN_USER ?? "").trim().replace(/^["']+|["']+$/g, "");

export async function audit(actor: string, action: string, target: string | null, details: object, req: Request) {
  await sql`insert into admin_audit (actor, action, target_user, details, ip) values (${actor}, ${action}, ${target}, ${sql.json(details as never)}, ${getIp(req)})`;
}

// ======================= TEMPORARY ADMIN LOGIN (internal testing only) =======================
// Works at /admin without any Vercel variables. Only a bcrypt hash of the password is stored here, not the password itself.
// BEFORE LAUNCH: set DISABLE_TEMP_ADMIN=1 in Vercel (or delete this block) and use ADMIN_USER + ADMIN_PASSWORD_HASH_B64.
export const TEMP_ADMIN_USER = "founder";
export const TEMP_ADMIN_HASH = "$2a$12$zol.PisdzcLxgJjX1RVYr.oUKQUz0w204Hx3tcaLTE4PyqFgcoOUy";
export const tempAdminEnabled = () => process.env.DISABLE_TEMP_ADMIN !== "1";
