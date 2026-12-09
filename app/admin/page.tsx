"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useState } from "react";
import { waMessage, waLink, reminderMessage, Creds } from "@/lib/whatsapp";

type Tab = "dashboard" | "clients" | "payments" | "packages" | "settings" | "activity";
const TABS: Tab[] = ["dashboard", "clients", "payments", "packages", "settings", "activity"];
const METHODS = ["jazzcash", "easypaisa", "bank", "cash", "other"];

async function api(url: string, method = "GET", body?: unknown) {
  const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) };
}
const money = (n: number) => "PKR " + Math.round(n).toLocaleString("en-US");
const fmt = (s: string | null) => (s ? new Date(s).toLocaleString("en-GB", { timeZone: "Asia/Karachi", dateStyle: "medium", timeStyle: "short" }) : "never");

function Field({ label, value, onChange, ph, type }: { label: string; value: string; onChange: (v: string) => void; ph?: string; type?: string }) {
  return <div><label>{label}</label><input type={type} value={value} placeholder={ph} onChange={(e) => onChange(e.target.value)} /></div>;
}
function Kpi({ title, value, sub }: { title: string; value: string; sub?: string }) {
  return <div className="card" style={{ margin: 0 }}><h3>{title}</h3><b style={{ fontSize: 22 }}>{value}</b>{sub && <div className="hint">{sub}</div>}</div>;
}

export default function Admin() {
  const [authed, setAuthed] = useState<boolean | null>(null); const [tab, setTab] = useState<Tab>("dashboard");
  const [users, setUsers] = useState<any[]>([]); const [pkgs, setPkgs] = useState<any[]>([]); const [dash, setDash] = useState<any>(null);
  const [an, setAn] = useState<any>(null); const [days, setDays] = useState(30); const [pay, setPay] = useState<any>(null);
  const [cfg, setCfg] = useState<Record<string, string>>({}); const [models, setModels] = useState<any[]>([]);
  const [health, setHealth] = useState<any>(null); const [rows, setRows] = useState<any[]>([]); const [actType, setActType] = useState<"audit" | "credits">("audit");
  const [msg, setMsg] = useState(""); const [login, setLogin] = useState({ username: "", password: "" });
  const [sent, setSent] = useState<{ text: string; phone: string | null; title: string } | null>(null);
  const [renew, setRenew] = useState<any>(null);
  const [f, setF] = useState({ display_name: "", whatsapp: "", package_id: "", daily_limit: "", credits: "", duration_days: "", notes: "" });
  const [tr, setTr] = useState({ display_name: "", whatsapp: "", count: "1" });
  const [pf, setPf] = useState({ name: "", price_pkr: "", total_credits: "", daily_limit: "", duration_days: "30", bulk_limit: "30", max_devices: "1" });
  const [pay1, setPay1] = useState({ user_id: "", amount_pkr: "", method: "jazzcash", reference: "", note: "" });
  const [nm, setNm] = useState({ model: "", kind: "video", cost_usd: "0.20", active: true });
  const origin = typeof location !== "undefined" ? (process.env.NEXT_PUBLIC_SITE_URL || location.origin) : "";

  const load = useCallback(async () => {
    const [a, b, d] = await Promise.all([api("/api/admin/users"), api("/api/admin/packages"), api("/api/admin/overview")]);
    if (a.status === 401) return setAuthed(false);
    setAuthed(true); setUsers(a.data.users ?? []); setPkgs(b.data.packages ?? []); setDash(d.ok && d.data?.alerts ? d.data : null);
    const failed = [a, b, d].find((x) => !x.ok);
    if (failed) { setMsg(failed.data.error ?? `Request failed (${failed.status})`); setHealth((await api("/api/admin/health")).data); } else setHealth(null);
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (authed && tab === "dashboard") api(`/api/admin/analytics?days=${days}`).then((r) => setAn(r.data)); }, [authed, tab, days, users]);
  useEffect(() => { if (authed && tab === "payments") api("/api/admin/payments").then((r) => setPay(r.data)); }, [authed, tab]);
  useEffect(() => { if (authed && tab === "settings") api("/api/admin/settings").then((r) => { setCfg(r.data.settings ?? {}); setModels(r.data.models ?? []); }); }, [authed, tab]);
  useEffect(() => { if (authed && tab === "activity") api(`/api/admin/audit?type=${actType}`).then((r) => setRows(r.data.rows ?? [])); }, [authed, tab, actType]);

  const run = async (p: Promise<{ ok: boolean; data: any }>, ok = "") => { const r = await p; setMsg(r.ok ? ok : r.data.error ?? "Failed"); if (r.ok) load(); return r; };
  const doLogin = async () => { const r = await api("/api/admin/login", "POST", login); if (r.ok) { setMsg(""); load(); } else setMsg(r.data.error ?? "Login failed"); };
  const credsFor = (u: any, password: string, pkg: string, daily: number, total: number): Creds => ({ name: u.display_name, loginUrl: origin + "/login", username: u.username, password, pkg, daily, total, expires: u.expires_at });

  const create = async () => {
    const r = await api("/api/admin/users", "POST", f); if (!r.ok) return setMsg(r.data.error ?? "Failed");
    const d = r.data; setSent({ text: waMessage(credsFor({ ...d.user, username: d.credentials.username }, d.credentials.password, d.package.name, d.daily, d.credits)), phone: d.user.whatsapp, title: `Account created for ${d.user.display_name}` });
    setMsg(""); setF({ ...f, display_name: "", whatsapp: "", notes: "" }); load();
  };
  const createTrials = async () => {
    const r = await api("/api/admin/trials", "POST", tr); if (!r.ok) return setMsg(r.data.error ?? "Failed");
    const d = r.data; const texts = d.trials.map((t: any) => waMessage(credsFor(t, t.password, "Free trial", d.daily, d.credits)));
    setSent({ text: texts.join("\n\n----------\n\n"), phone: d.trials.length === 1 ? d.trials[0].whatsapp : null, title: `${d.trials.length} trial account(s), valid ${d.hours} hours` }); setMsg(""); load();
  };
  const act = async (u: any, body: Record<string, unknown>, ask?: string) => {
    if (ask && !confirm(ask)) return;
    const r = await api(`/api/admin/users/${u.id}`, "PATCH", body); if (!r.ok) return setMsg(r.data.error ?? "Failed"); setMsg("");
    if (r.data.password) setSent({ text: waMessage(credsFor(u, r.data.password, u.package ?? "Custom", u.daily_limit, u.credits_balance)), phone: u.whatsapp, title: `New password for ${u.display_name}` });
    load();
  };
  const submitRenew = async () => { const { id, ...b } = renew; const r = await api(`/api/admin/users/${id}`, "PATCH", { action: "renew", ...b }); if (!r.ok) return setMsg(r.data.error ?? "Failed"); setMsg("Renewed and payment recorded"); setRenew(null); load(); };

  if (authed === null) return <div className="so">Loading...</div>;
  if (!authed) return (<div className="so"><div className="card" style={{ width: 340, textAlign: "left" }}><h1 style={{ fontSize: 20 }}>Admin</h1>
    <Field label="Username" value={login.username} onChange={(v) => setLogin({ ...login, username: v })} />
    <label>Password</label><input type="password" autoComplete="current-password" value={login.password} onChange={(e) => setLogin({ ...login, password: e.target.value })} onKeyDown={(e) => e.key === "Enter" && doLogin()} />
    {msg && <p role="alert" style={{ color: "#e5484d", fontSize: 13 }}>{msg}</p>}<button className="go" style={{ width: "100%" }} onClick={doLogin}>Sign in</button></div></div>);

  const alertRow = (a: any, expired: boolean) => <tr key={a.id}><td><b>{a.display_name}</b> {a.is_trial && <span className="st">TRIAL</span>}<br /><small>{a.username}</small></td><td>{fmt(a.expires_at)}</td><td>{a.credits_balance}</td>
    <td><div className="bar2" style={{ margin: 0 }}><a className="ghost lnk" style={{ padding: "4px 10px", width: "auto", textDecoration: "none", color: "inherit" }} href={waLink(a.whatsapp, reminderMessage(a.display_name, a.expires_at, a.credits_balance, expired))} target="_blank" rel="noopener noreferrer">Remind on WhatsApp</a>
      <button className="ghost" onClick={() => { setTab("clients"); setRenew({ id: a.id, name: a.display_name, package_id: "", amount_pkr: "", method: "jazzcash", reference: "", days: "", credits: "" }); }}>Renew</button></div></td></tr>;
  const maxBar = Math.max(1, ...(an?.daily ?? []).map((d: any) => d.credits));

  return (<div className="main"><div className="bar2" style={{ justifyContent: "space-between" }}><h1>Admin</h1>
    <div className="bar2">{TABS.map((t) => <button key={t} className={"chip" + (tab === t ? " on" : "")} onClick={() => setTab(t)}>{t}{t === "dashboard" && dash?.alerts && dash.alerts.expiring.length + dash.alerts.expired.length > 0 ? ` (${dash.alerts.expiring.length + dash.alerts.expired.length})` : ""}</button>)}
      <button className="ghost" onClick={async () => { await api("/api/admin/logout", "POST"); setAuthed(false); }}>Sign out</button></div></div>
    {health && <div className="card warn" role="alert"><b>Setup check: something needs fixing</b>
      {health.db?.error && <div>Database: {health.db.error}</div>}
      {health.db?.missing_tables?.length > 0 && <div>Missing tables: {health.db.missing_tables.join(", ")}. Run the whole sql/schema.sql in the Supabase SQL Editor.</div>}
      {health.db?.missing_functions?.length > 0 && <div>Missing functions: {health.db.missing_functions.join(", ")}. Run the whole sql/schema.sql again.</div>}
      {Object.entries(health.env ?? {}).filter(([, v]) => !v).map(([k]) => <div key={k}>Missing or invalid setting in Vercel: <b>{k}</b></div>)}
      <div className="bar2" style={{ marginTop: 8 }}><button className="ghost" onClick={load}>Check again</button></div></div>}
    {dash?.temp_admin && <div className="card warn" role="status"><b>Temporary admin login is ON</b>Anyone who knows the temporary username and password can open this panel. Before launch set DISABLE_TEMP_ADMIN=1 in Vercel and use ADMIN_USER + ADMIN_PASSWORD_HASH_B64.</div>}
    {dash?.maintenance && <div className="card warn" role="status"><b>Maintenance mode is ON</b> Clients cannot generate. Turn it off in Settings.</div>}
    {msg && <div className="card warn" role="alert">{msg}</div>}
    {sent && <div className="card" style={{ borderColor: "#12a36a" }}><h3>{sent.title}</h3><p className="hint">Passwords are shown only now. They are stored hashed and cannot be viewed again.</p>
      <textarea value={sent.text} onChange={(e) => setSent({ ...sent, text: e.target.value })} style={{ minHeight: 230 }} />
      <div className="bar2" style={{ marginTop: 10 }}><button className="go" style={{ marginTop: 0 }} onClick={async () => { await navigator.clipboard.writeText(sent.text); setMsg("Copied to clipboard"); }}>Copy</button>
        <a className="go lnk" style={{ marginTop: 0, width: "auto", padding: "10px 18px" }} href={waLink(sent.phone, sent.text)} target="_blank" rel="noopener noreferrer">{sent.phone ? "Send on WhatsApp" : "Share via WhatsApp"}</a><button className="ghost" onClick={() => setSent(null)}>Done</button></div></div>}

    {tab === "dashboard" && dash && <>
      <div className="bar2"><label style={{ margin: 0 }}>Period</label><select style={{ width: "auto", margin: 0 }} value={days} onChange={(e) => setDays(+e.target.value)}>{[7, 30, 90, 365].map((d) => <option key={d} value={d}>Last {d} days</option>)}</select></div>
      {an && <div className="pgrid" style={{ marginTop: 0, gridTemplateColumns: "repeat(auto-fit,minmax(200px,1fr))" }}>
        <Kpi title="Revenue (payments)" value={money(an.revenue_pkr)} sub={`${an.payments} payments`} />
        <Kpi title="Estimated API cost" value={money(an.cost_pkr)} sub={`$${an.cost_usd.toFixed(2)} at ${an.fx} PKR/USD`} />
        <Kpi title="Profit" value={money(an.profit_pkr)} sub={an.margin_pct == null ? "no revenue yet" : `${an.margin_pct}% margin`} />
        <Kpi title="Clients" value={`${dash.kpis.active_clients} active`} sub={`${dash.kpis.active_trials} trials · ${dash.kpis.credits_today} credits used today`} />
        <Kpi title="Generations" value={`${an.items} items`} sub={`${an.failed} failed · credits sold ${an.credits_sold} / used ${an.credits_used}`} /></div>}
      <div className="card" style={{ overflowX: "auto" }}><h3>Renewal alerts (next {dash.alert_days} days)</h3>
        {dash.alerts.expiring.length + dash.alerts.expired.length + dash.alerts.low.length === 0 ? <div className="empty">Nothing needs attention</div> : <table className="tbl"><thead><tr><th>Client</th><th>Expires</th><th>Credits</th><th></th></tr></thead><tbody>
          {dash.alerts.expiring.map((a: any) => alertRow(a, false))}{dash.alerts.expired.map((a: any) => alertRow(a, true))}</tbody></table>}
        {dash.alerts.low.length > 0 && <p className="hint">Low credits (under 50): {dash.alerts.low.map((a: any) => `${a.display_name} (${a.credits_balance})`).join(", ")}</p>}</div>
      {an && <><div className="card"><h3>Credits used per day (Pakistan time)</h3>{an.daily.length === 0 ? <div className="empty">No usage yet</div> :
        <div style={{ display: "flex", alignItems: "flex-end", gap: 4, height: 120 }}>{an.daily.map((d: any) => <div key={d.day} title={`${d.day}: ${d.credits}`} style={{ flex: 1, minWidth: 6, height: Math.max(4, (d.credits / maxBar) * 100) + "%", background: "var(--blue)", borderRadius: 3 }} />)}</div>}</div>
        <div className="split"><div className="card" style={{ overflowX: "auto" }}><h3>Cost by model</h3><table className="tbl"><thead><tr><th>Model</th><th>Items</th><th>Failed</th><th>Cost</th></tr></thead><tbody>
          {an.models.map((m: any) => <tr key={m.model}><td>{m.model}</td><td>{m.items}</td><td>{m.failed}</td><td>{money(m.cost_pkr)}</td></tr>)}</tbody></table></div>
        <div className="card" style={{ overflowX: "auto" }}><h3>Client profitability (lowest profit first)</h3><table className="tbl"><thead><tr><th>Client</th><th>Paid</th><th>API cost</th><th>Profit</th></tr></thead><tbody>
          {an.clients.map((c: any) => <tr key={c.id}><td>{c.display_name}<br /><small>{c.items} items</small></td><td>{money(c.revenue)}</td><td>{money(c.cost_pkr)}</td><td style={{ color: c.profit_pkr < 0 ? "#e5484d" : undefined }}>{money(c.profit_pkr)}</td></tr>)}</tbody></table></div></div>
        <p className="hint">Cost is an estimate: your per-item price (Settings) x items that did not fail. Revenue counts payments recorded in this period, so a client who paid last month and generates this month shows cost without revenue.</p></>}</>}

    {tab === "clients" && <>
      {renew && <div className="card" style={{ borderColor: "var(--blue)" }}><h3>Renew {renew.name} (payment received)</h3><div className="row">
        <div><label>Package</label><select value={renew.package_id} onChange={(e) => { const p = pkgs.find((x) => x.id === e.target.value); setRenew({ ...renew, package_id: e.target.value, amount_pkr: p ? String(p.price_pkr) : "" }); }}><option value="">Choose...</option>{pkgs.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
        <Field label="Amount received (PKR)" value={renew.amount_pkr} onChange={(v) => setRenew({ ...renew, amount_pkr: v })} />
        <div><label>Method</label><select value={renew.method} onChange={(e) => setRenew({ ...renew, method: e.target.value })}>{METHODS.map((m) => <option key={m}>{m}</option>)}</select></div></div>
        <div className="row"><Field label="Reference / transaction ID" value={renew.reference} onChange={(v) => setRenew({ ...renew, reference: v })} /><Field label="Days (blank = package)" value={renew.days} onChange={(v) => setRenew({ ...renew, days: v })} /><Field label="Credits to add (blank = package)" value={renew.credits} onChange={(v) => setRenew({ ...renew, credits: v })} /></div>
        <p className="hint">Renewing extends the expiry, adds the credits to what is left, applies the package daily and device limits, converts a trial, and records the payment.</p>
        <div className="bar2"><button className="go" style={{ marginTop: 0 }} disabled={!renew.package_id || renew.amount_pkr === ""} onClick={submitRenew}>Renew and record payment</button><button className="ghost" onClick={() => setRenew(null)}>Cancel</button></div></div>}
      <div className="split"><div className="card"><h3>Create client account</h3>
        <div className="row"><Field label="Client name" value={f.display_name} onChange={(v) => setF({ ...f, display_name: v })} /><Field label="WhatsApp" value={f.whatsapp} ph="03xx xxxxxxx" onChange={(v) => setF({ ...f, whatsapp: v })} /></div>
        <label>Package</label><select value={f.package_id} onChange={(e) => setF({ ...f, package_id: e.target.value })}><option value="">Choose...</option>{pkgs.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name} · PKR {p.price_pkr}</option>)}</select>
        <div className="row"><Field label="Daily limit (blank = package)" value={f.daily_limit} onChange={(v) => setF({ ...f, daily_limit: v })} /><Field label="Credits (blank = package)" value={f.credits} onChange={(v) => setF({ ...f, credits: v })} /><Field label="Days (blank = package)" value={f.duration_days} onChange={(v) => setF({ ...f, duration_days: v })} /></div>
        <Field label="Private notes" value={f.notes} onChange={(v) => setF({ ...f, notes: v })} />
        <button className="go" disabled={!f.display_name.trim() || !f.package_id} onClick={create}>Create account + login</button></div>
        <div className="card"><h3>Free trial accounts</h3><p className="hint">Defaults ({cfg.trial_credits ?? 50} credits, {cfg.trial_hours ?? 24} hours, 1 device) are in Settings.</p>
          <div className="row"><Field label="Name (optional)" value={tr.display_name} onChange={(v) => setTr({ ...tr, display_name: v })} /><Field label="WhatsApp (optional)" value={tr.whatsapp} onChange={(v) => setTr({ ...tr, whatsapp: v })} /><Field label="How many (1-20)" value={tr.count} onChange={(v) => setTr({ ...tr, count: v })} /></div>
          <button className="go" onClick={createTrials}>Create trial(s)</button> <a className="ghost lnk" style={{ padding: "10px 14px", marginLeft: 8, textDecoration: "none", color: "inherit" }} href="/api/admin/export?type=users">Export clients CSV</a></div></div>
      <div className="card" style={{ overflowX: "auto" }}><h3>Clients ({users.length})</h3><table className="tbl"><thead><tr><th>Client</th><th>Package</th><th>Today</th><th>Credits</th><th>Devices</th><th>Expires</th><th>Last login</th><th>Actions</th></tr></thead><tbody>
        {users.map((u) => { const expired = new Date(u.expires_at) < new Date(); return <tr key={u.id}>
          <td><b>{u.display_name}</b> {u.is_trial && <span className="st">TRIAL</span>}<br /><small>{u.username} · {u.whatsapp ?? "no number"}</small></td><td>{u.package ?? (u.is_trial ? "Trial" : "Custom")}</td>
          <td>{u.used_today} / {u.daily_limit}</td><td>{u.credits_balance}</td><td>{u.devices} / {u.max_devices}</td>
          <td>{fmt(u.expires_at)}{expired && <><br /><span className="st Failed">Expired</span></>}</td><td>{fmt(u.last_login_at)}</td>
          <td><div className="bar2" style={{ margin: 0 }}><span className={"st " + (u.status === "active" ? "Ready" : "Failed")}>{u.status}</span>
            {u.status === "active" ? <button className="ghost" onClick={() => act(u, { action: "suspend" }, `Suspend ${u.display_name}? Blocked immediately.`)}>Suspend</button> : <button className="ghost" onClick={() => act(u, { action: "activate" })}>Activate</button>}
            <button className="ghost" onClick={() => setRenew({ id: u.id, name: u.display_name, package_id: "", amount_pkr: "", method: "jazzcash", reference: "", days: "", credits: "" })}>Renew</button>
            <button className="ghost" onClick={() => act(u, { action: "reset_password" }, `Reset password for ${u.display_name}?`)}>Reset password</button>
            <button className="ghost" onClick={() => { const a = prompt("Credits to add (minus to remove):"); if (!a) return; const reason = prompt("Reason (required):"); if (reason) act(u, { action: "add_credits", amount: Number(a), reason }); }}>± Credits</button>
            <button className="ghost" onClick={() => { const a = prompt("New daily limit:", String(u.daily_limit)); if (a) act(u, { action: "set_daily_limit", daily_limit: Number(a) }); }}>Daily limit</button>
            <button className="ghost" onClick={() => act(u, { action: "reset_devices" }, `Log ${u.display_name} out of all devices?`)}>Reset devices</button>
            <button className="ghost" onClick={() => { const a = prompt("Max devices:", String(u.max_devices)); if (a) act(u, { action: "set_max_devices", max_devices: Number(a) }); }}>Max devices</button>
            <button className="ghost" onClick={() => { const a = prompt("Extend by how many days?", "30"); if (a) act(u, { action: "extend", days: Number(a) }); }}>Extend</button></div></td></tr>; })}</tbody></table></div></>}

    {tab === "payments" && <>{pay && <div className="pgrid" style={{ marginTop: 0, gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))" }}><Kpi title="Today" value={money(pay.totals.today)} /><Kpi title="This month" value={money(pay.totals.month)} /><Kpi title="All time" value={money(pay.totals.total)} /></div>}
      <div className="card"><h3>Record a payment</h3><div className="row"><div><label>Client</label><select value={pay1.user_id} onChange={(e) => setPay1({ ...pay1, user_id: e.target.value })}><option value="">Choose...</option>{users.map((u) => <option key={u.id} value={u.id}>{u.display_name} ({u.username})</option>)}</select></div>
        <Field label="Amount (PKR)" value={pay1.amount_pkr} onChange={(v) => setPay1({ ...pay1, amount_pkr: v })} /><div><label>Method</label><select value={pay1.method} onChange={(e) => setPay1({ ...pay1, method: e.target.value })}>{METHODS.map((m) => <option key={m}>{m}</option>)}</select></div></div>
        <div className="row"><Field label="Reference / transaction ID" value={pay1.reference} onChange={(v) => setPay1({ ...pay1, reference: v })} /><Field label="Note" value={pay1.note} onChange={(v) => setPay1({ ...pay1, note: v })} /></div>
        <div className="bar2"><button className="go" style={{ marginTop: 0 }} disabled={!pay1.user_id || !pay1.amount_pkr} onClick={async () => { const r = await run(api("/api/admin/payments", "POST", pay1), "Payment recorded"); if (r.ok) { setPay1({ ...pay1, amount_pkr: "", reference: "", note: "" }); api("/api/admin/payments").then((x) => setPay(x.data)); } }}>Save payment</button>
          <a className="ghost lnk" style={{ padding: "10px 14px", textDecoration: "none", color: "inherit" }} href="/api/admin/export?type=payments">Export payments CSV</a></div><p className="hint">Renewals record their payment automatically; use this for anything else.</p></div>
      <div className="card" style={{ overflowX: "auto" }}><table className="tbl"><thead><tr><th>Date</th><th>Client</th><th>Amount</th><th>Method</th><th>Reference</th><th>Package</th></tr></thead><tbody>
        {(pay?.payments ?? []).map((p: any) => <tr key={p.id}><td>{fmt(p.paid_at)}</td><td>{p.display_name}<br /><small>{p.username}</small></td><td><b>{money(p.amount_pkr)}</b></td><td>{p.method}</td><td>{p.reference ?? ""}<br /><small>{p.note ?? ""}</small></td><td>{p.package ?? ""}</td></tr>)}</tbody></table></div></>}

    {tab === "packages" && <><div className="card"><h3>New package</h3><div className="row">{(["name", "price_pkr", "total_credits", "daily_limit", "duration_days", "bulk_limit", "max_devices"] as const).map((k) => <Field key={k} label={k.replace("_", " ")} value={pf[k]} onChange={(v) => setPf({ ...pf, [k]: v })} />)}</div>
      <button className="go" onClick={() => run(api("/api/admin/packages", "POST", pf), "Package added")}>Add package</button></div>
      <div className="card" style={{ overflowX: "auto" }}><table className="tbl"><thead><tr><th>Name</th><th>PKR</th><th>Credits</th><th>Daily</th><th>Days</th><th>Bulk</th><th>Devices</th></tr></thead><tbody>
        {pkgs.map((p) => <tr key={p.id}><td><b>{p.name}</b></td><td>{p.price_pkr}</td><td>{p.total_credits}</td><td>{p.daily_limit}</td><td>{p.duration_days}</td><td>{p.bulk_limit}</td><td>{p.max_devices}</td></tr>)}</tbody></table></div></>}

    {tab === "settings" && <>
      <div className="card" style={{ borderColor: cfg.maintenance === "on" ? "#e5484d" : undefined }}><h3>Maintenance mode</h3>
        <p className="hint">When ON, no client can start a generation (they see your message). Logins, history and this admin panel keep working.</p>
        <Field label="Message shown to clients" value={cfg.maintenance_message ?? ""} onChange={(v) => setCfg({ ...cfg, maintenance_message: v })} />
        <div className="bar2"><button className="go" style={{ marginTop: 0, background: cfg.maintenance === "on" ? "#12a36a" : "#e5484d" }} onClick={async () => { const to = cfg.maintenance === "on" ? "off" : "on"; if (to === "on" && !confirm("Turn maintenance ON? Clients cannot generate until you turn it off.")) return; const r = await run(api("/api/admin/settings", "PATCH", { settings: { maintenance: to, maintenance_message: cfg.maintenance_message } }), `Maintenance ${to}`); if (r.ok) setCfg({ ...cfg, maintenance: to }); }}>{cfg.maintenance === "on" ? "Turn maintenance OFF" : "Turn maintenance ON"}</button>
          <span className={"st " + (cfg.maintenance === "on" ? "Failed" : "Ready")}>{cfg.maintenance === "on" ? "ON" : "off"}</span></div></div>
      <div className="card"><h3>Business settings</h3><div className="row">{([["usd_pkr", "USD to PKR rate"], ["alert_days", "Renewal alert (days before)"], ["trial_credits", "Trial credits"], ["trial_daily", "Trial daily limit"], ["trial_hours", "Trial length (hours)"]] as const).map(([k, l]) => <Field key={k} label={l} value={cfg[k] ?? ""} onChange={(v) => setCfg({ ...cfg, [k]: v })} />)}</div>
        <button className="go" onClick={() => run(api("/api/admin/settings", "PATCH", { settings: { usd_pkr: cfg.usd_pkr, alert_days: cfg.alert_days, trial_credits: cfg.trial_credits, trial_daily: cfg.trial_daily, trial_hours: cfg.trial_hours } }), "Settings saved")}>Save</button></div>
      <div className="card" style={{ overflowX: "auto" }}><h3>Model API cost (USD per generated item) and availability</h3><p className="hint">The values below are samples. Enter your real provider price per image/video. Untick Active to hide a model from clients immediately.</p>
        <table className="tbl"><thead><tr><th>Model</th><th>Type</th><th>Cost USD</th><th>Active</th><th></th></tr></thead><tbody>
          {models.map((m, i) => <tr key={m.model}><td>{m.model}</td><td>{m.kind}</td><td><input style={{ width: 90, margin: 0 }} value={m.cost_usd} onChange={(e) => setModels(models.map((x, j) => j === i ? { ...x, cost_usd: e.target.value } : x))} /></td>
            <td><input type="checkbox" style={{ width: "auto", margin: 0 }} checked={m.active} onChange={(e) => setModels(models.map((x, j) => j === i ? { ...x, active: e.target.checked } : x))} /></td>
            <td><button className="ghost" onClick={() => run(api("/api/admin/settings", "PATCH", { model: m }), `${m.model} saved`)}>Save</button></td></tr>)}
          <tr><td><input style={{ margin: 0 }} placeholder="New model name" value={nm.model} onChange={(e) => setNm({ ...nm, model: e.target.value })} /></td><td><select style={{ margin: 0 }} value={nm.kind} onChange={(e) => setNm({ ...nm, kind: e.target.value })}><option>video</option><option>image</option></select></td>
            <td><input style={{ width: 90, margin: 0 }} value={nm.cost_usd} onChange={(e) => setNm({ ...nm, cost_usd: e.target.value })} /></td><td></td>
            <td><button className="ghost" disabled={!nm.model.trim()} onClick={async () => { const r = await run(api("/api/admin/settings", "PATCH", { model: { ...nm, model: nm.model.trim() } }), "Model added"); if (r.ok) { setNm({ ...nm, model: "" }); api("/api/admin/settings").then((x) => setModels(x.data.models ?? [])); } }}>Add</button></td></tr></tbody></table>
        <p className="hint">A new model name must also exist in the app's model list (MODELS in app/page.tsx) before clients can pick it.</p></div></>}

    {tab === "activity" && <><div className="bar2"><button className={"chip" + (actType === "audit" ? " on" : "")} onClick={() => setActType("audit")}>Admin audit</button><button className={"chip" + (actType === "credits" ? " on" : "")} onClick={() => setActType("credits")}>Credit log</button></div>
      <div className="card" style={{ overflowX: "auto" }}><table className="tbl"><tbody>{rows.map((r) => <tr key={String(r.id)}><td>{fmt(String(r.created_at))}</td>
        {actType === "audit" ? <><td>{String(r.actor)}</td><td><b>{String(r.action)}</b></td><td>{String(r.username ?? "")}</td><td><small>{JSON.stringify(r.details)}</small></td><td><small>{String(r.ip ?? "")}</small></td></>
          : <><td>{String(r.display_name)} <small>{String(r.username)}</small></td><td>{String(r.kind)}</td><td>{Number(r.delta) > 0 ? "+" : ""}{String(r.delta)}</td><td>bal {String(r.balance_after)}</td><td><small>{String(r.reason ?? "")}</small></td></>}</tr>)}</tbody></table></div></>}
  </div>);
}
