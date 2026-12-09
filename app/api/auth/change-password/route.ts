import bcrypt from "bcryptjs";
import { sql, USER_COLS, UserRow } from "@/lib/db";
import { requireClient } from "@/lib/auth";
import { allow } from "@/lib/ratelimit";
import { json, sameOrigin, safe } from "@/lib/http";

async function POST_(req: Request) {
  const bad = sameOrigin(req); if (bad) return bad;
  const u = await requireClient(); if (!u) return json({ error: "Not signed in" }, 401);
  if (!(await allow(`pw:${u.id}`, 10, 900))) return json({ error: "Too many attempts" }, 429);
  const b = await req.json().catch(() => ({}));
  if (typeof b.current !== "string" || typeof b.next !== "string") return json({ error: "Missing fields" }, 400);
  if (b.next.length < 8 || b.next.length > 100) return json({ error: "New password must be 8 to 100 characters" }, 400);
  const [full] = await sql<UserRow[]>`select ${USER_COLS} from users where id = ${u.id}`;
  if (!(await bcrypt.compare(b.current, full.password_hash))) return json({ error: "Current password is wrong" }, 401);
  await sql`update users set password_hash = ${await bcrypt.hash(b.next, 12)}, must_change_password = false where id = ${u.id}`;
  return json({ ok: true });
}
export const POST = safe(POST_);
export const dynamic = "force-dynamic";
