import { NextResponse } from "next/server";

export const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
export const getIp = (req: Request) => (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";

/** Blocks cross-site POSTs (CSRF). Browsers always send Origin on cross-site fetches. */
export function sameOrigin(req: Request) {
  const o = req.headers.get("origin"); if (!o) return null;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  try { if (new URL(o).host !== host) return json({ error: "Bad origin" }, 403); } catch { return json({ error: "Bad origin" }, 403); }
  return null;
}
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const int = (v: unknown, min: number, max: number) => { const n = Number(v); return Number.isInteger(n) && n >= min && n <= max ? n : null; };

/** Turns an unexpected crash into a readable JSON error instead of an empty 500. detail=true is for admin routes only. */
export const safe = <A extends unknown[]>(fn: (...a: A) => Promise<Response>, detail = false) => async (...a: A): Promise<Response> => {
  try { return await fn(...a); }
  catch (e) {
    if (typeof e === "object" && e !== null && "digest" in e) throw e;   // Next.js internal signals (dynamic rendering, redirects) must pass through
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[api error]", msg);
    return json({ error: detail ? "Server error: " + msg.slice(0, 300) : "Server error. Please try again in a moment." }, 500);
  }
};
