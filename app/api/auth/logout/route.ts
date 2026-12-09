import { clearSession } from "@/lib/auth";
import { json, sameOrigin, safe } from "@/lib/http";
async function POST_(req: Request) { const bad = sameOrigin(req); if (bad) return bad; clearSession("os_session"); return json({ ok: true }); }
export const POST = safe(POST_);
export const dynamic = "force-dynamic";
