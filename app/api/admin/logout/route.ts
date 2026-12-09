import { clearSession } from "@/lib/auth";
import { json, sameOrigin, safe } from "@/lib/http";
async function POST_(req: Request) { const bad = sameOrigin(req); if (bad) return bad; clearSession("os_admin"); return json({ ok: true }); }
export const POST = safe(POST_, true);
export const dynamic = "force-dynamic";
