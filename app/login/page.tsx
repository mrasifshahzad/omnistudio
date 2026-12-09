"use client";
import { useState } from "react";

async function post(url: string, body: unknown) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { ok: r.ok, data: await r.json().catch(() => ({})) };
}

export default function Login() {
  const [u, setU] = useState(""); const [p, setP] = useState("");
  const [step, setStep] = useState<"login" | "change">("login");
  const [cur, setCur] = useState(""); const [next, setNext] = useState(""); const [next2, setNext2] = useState("");
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);

  const signIn = async () => {
    setBusy(true); setErr("");
    const r = await post("/api/auth/login", { username: u, password: p });
    setBusy(false);
    if (!r.ok) return setErr(r.data.error ?? "Sign in failed");
    if (r.data.must_change_password) { setCur(p); setStep("change"); } else location.href = "/";
  };
  const change = async () => {
    if (next !== next2) return setErr("The two new passwords do not match");
    setBusy(true); setErr("");
    const r = await post("/api/auth/change-password", { current: cur, next });
    setBusy(false);
    if (!r.ok) return setErr(r.data.error ?? "Could not change password");
    location.href = "/";
  };

  return (<div className="so"><div className="card" style={{ width: 360, textAlign: "left" }}>
    <h1 style={{ fontSize: 22 }}>OmniStudio</h1>
    {step === "login" ? <>
      <p className="sub">Sign in with the details sent to you on WhatsApp.</p>
      <label htmlFor="u">Username</label><input id="u" autoComplete="username" autoCapitalize="none" value={u} onChange={(e) => setU(e.target.value)} />
      <label htmlFor="p">Password</label><input id="p" type="password" autoComplete="current-password" value={p} onChange={(e) => setP(e.target.value)} onKeyDown={(e) => e.key === "Enter" && signIn()} />
      {err && <p role="alert" style={{ color: "#e5484d", fontSize: 13 }}>{err}</p>}
      <button className="go" style={{ width: "100%" }} disabled={busy || !u || !p} onClick={signIn}>{busy ? "Signing in..." : "Sign in"}</button>
    </> : <>
      <p className="sub">First login: please choose your own password (at least 8 characters).</p>
      <label htmlFor="n1">New password</label><input id="n1" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
      <label htmlFor="n2">Repeat new password</label><input id="n2" type="password" autoComplete="new-password" value={next2} onChange={(e) => setNext2(e.target.value)} />
      {err && <p role="alert" style={{ color: "#e5484d", fontSize: 13 }}>{err}</p>}
      <button className="go" style={{ width: "100%" }} disabled={busy || next.length < 8} onClick={change}>{busy ? "Saving..." : "Save password and continue"}</button>
    </>}
  </div></div>);
}
