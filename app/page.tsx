"use client";
import { useState, useEffect, useRef } from "react";

// ---------- helpers ----------
const DEMO = false;
const EXT = "mp4";
const JOB_COST = 10;               // default credits per generated video/image
const BATCH_CONCURRENCY = 5;       // generate 5 videos at a time in bulk

const MODELS = {
  video: [
    { name: "OmniFlash Fast", credits: 10, note: "Quick renders, lowest credits" },
    { name: "Veo 3.1", credits: 20, note: "Best quality, cinematic" },
    { name: "Veo 3.1 Fast", credits: 15, note: "Veo look, faster turnaround" },
    { name: "Veo 3", credits: 15, note: "Stable cinematic model" },
  ],
  image: [
    { name: "Imagen 4", credits: 10, note: "Photoreal, detailed" },
    { name: "Nano Banana 2", credits: 5, note: "Fast image + edits" },
    { name: "GPT Image", credits: 10, note: "Strong prompt following" },
  ],
};

const FEATURED_VIDEO = "https://files.catbox.moe/owo79x.mp4";
const RETENTION = 48 * 60 * 60 * 1000; // generation history is kept for 48 hours
const STORE_KEY = "omnistudio:v1";

const PLANS = [
  { id: "lite", name: "Lite", tag: "For everyday AI creation", badges: ["LITE"], hot: false, price: "2,249", credits: 3825, bulk: 30,
    features: ["Bulk Generation", "Reference to Video", "Reference to Image", "Character Consistency", "Thumbnail Generator"] },
  { id: "starter", name: "Starter", tag: "For content creators", badges: ["STARTER"], hot: false, price: "2,999", credits: 5100, bulk: 30,
    features: ["Bulk Generation", "Reference to Image", "First & Last Frame", "Thumbnail Generator", "Character Consistency", "Reference to Video"] },
  { id: "growth", name: "Growth", tag: "For power users & teams", badges: ["BEST VALUE", "MOST POPULAR"], hot: true, price: "5,499", credits: 9600, bulk: 50,
    features: ["Reference to Video", "Reference to Image", "Thumbnail Generator", "Character Consistency"] },
  { id: "pro", name: "Pro", tag: "For agencies & professionals", badges: ["PRO", "FOR CREATORS"], hot: false, price: "8,999", credits: 16800, bulk: 100,
    features: ["Image to Video", "Reference to Video", "Reference to Image", "Thumbnail Generator", "Character Consistency", "First & Last Frame"] },
];

const TITLES: Record<string, string> = { home: "Home", jobs: "My Jobs", history: "Generation History", plans: "Upgrade Plans" };
const leftLabel = (ms: number) => { const m = Math.max(0, Math.floor(ms / 60000)); return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`; };
const fileName = (n: number, ext = EXT) => `Video ${n}.${ext}`;

/** Parses lines and preserves explicit leading numbers (e.g. "1. Prompt" or "4) Prompt") */
const parsePromptLines = (text: string, fallbackStart: number) => {
  const rawLines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  let autoNo = fallbackStart;
  return rawLines.map((line) => {
    const match = line.match(/^(\d+)[\.\)\-:\s]+(.*)$/);
    if (match && match[2].trim()) {
      const explicitNo = parseInt(match[1], 10);
      autoNo = Math.max(autoNo, explicitNo + 1);
      return { n: explicitNo, prompt: match[2].trim() };
    }
    const assigned = autoNo++;
    return { n: assigned, prompt: line };
  });
};

const DEMO_FAIL = /\b(violation|blocked)\b/i;

// ---- dependency-free ZIP writer ----
const CRC_TABLE = (() => { const t: number[] = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b: Uint8Array) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

function makeZipBytes(files: { name: string; data: Uint8Array }[]): Uint8Array[] {
  const enc = new TextEncoder(); const out: Uint8Array[] = []; const cen: Uint8Array[] = []; let off = 0;
  for (const f of files) {
    const nm = enc.encode(f.name), crc = crc32(f.data), size = f.data.length;
    const l = new DataView(new ArrayBuffer(30));
    l.setUint32(0, 0x04034b50, true); l.setUint16(4, 20, true); l.setUint16(6, 0x0800, true); l.setUint16(12, 0x21, true);
    l.setUint32(14, crc, true); l.setUint32(18, size, true); l.setUint32(22, size, true); l.setUint16(26, nm.length, true);
    out.push(new Uint8Array(l.buffer), nm, f.data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(14, 0x21, true);
    c.setUint32(16, crc, true); c.setUint32(20, size, true); c.setUint32(24, size, true); c.setUint16(28, nm.length, true); c.setUint32(42, off, true);
    cen.push(new Uint8Array(c.buffer), nm);
    off += 30 + nm.length + size;
  }
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
  e.setUint32(12, cen.reduce((a, p) => a + p.length, 0), true); e.setUint32(16, off, true);
  return [...out, ...cen, new Uint8Array(e.buffer)];
}
const makeZip = (files: { name: string; data: Uint8Array }[]) =>
  new Blob(makeZipBytes(files) as BlobPart[], { type: "application/zip" });

/** Fetches real generated video/image bytes from the job's output URL. */
const getAsset = async (j: { url?: string; prompt: string; model: string }): Promise<Uint8Array> => {
  if (!j.url) {
    throw new Error("Video URL not ready yet.");
  }
  const res = await fetch(j.url);
  if (!res.ok) {
    throw new Error(`Failed to download file (${res.status})`);
  }
  const buf = await res.arrayBuffer();
  return new Uint8Array(buf);
};

function save(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}

// ---------- UI ----------

type Kind = "char" | "video" | "bulk" | "generic";
type Tool = { id: string; name: string; sub: string; group: string; ico: string; col: string; kind: Kind; input?: string };
const G = { img: "Image Generation", vid: "Video Generation", con: "Content Creation", aud: "Audio", yt: "YouTube Tools", stk: "Stock Media", voi: "Voice" };
const T: Tool[] = [
  { id: "single", name: "Single Image", sub: "Imagen 4, GPT Image", group: G.img, ico: "🖼", col: "#dbe8ff", kind: "generic", input: "Prompt" },
  { id: "bulkimg", name: "Bulk Images", sub: "Up to 50 prompts", group: G.img, ico: "▦", col: "#dbe8ff", kind: "bulk" },
  { id: "ref", name: "Reference to Image", sub: "Imagen 4 with refs", group: G.img, ico: "🖼", col: "#dbe8ff", kind: "generic", input: "Prompt" },
  { id: "vgen", name: "Video Gen", sub: "OmniFlash, text to video", group: G.vid, ico: "🎥", col: "#dbe8ff", kind: "video" },
  { id: "batch", name: "Batch Video", sub: "Unlimited prompts", group: G.vid, ico: "▦", col: "#dbe8ff", kind: "bulk" },
  { id: "ext", name: "Video Extender", sub: "Chain videos", group: G.vid, ico: "🔗", col: "#dbe8ff", kind: "generic", input: "Prompt for the next clip" },
  { id: "i2v", name: "Image to Video", sub: "Start & End frame", group: G.vid, ico: "🖼", col: "#dbe8ff", kind: "video" },
  { id: "bi2v", name: "Bulk Image to Video", sub: "Plan limit applies", group: G.vid, ico: "▦", col: "#dbe8ff", kind: "bulk" },
  { id: "ing", name: "Ingredients to Video", sub: "Up to 3 refs", group: G.vid, ico: "🧪", col: "#dbe8ff", kind: "video" },
  { id: "ugc", name: "UGC Product Video", sub: "AI-enhanced OmniFlash", group: G.vid, ico: "📦", col: "#dbe8ff", kind: "generic", input: "Product description" },
  { id: "thumb", name: "YT Thumbnail Gen", sub: "Style-matched", group: G.con, ico: "▭", col: "#e6e3ff", kind: "generic", input: "Text to add on thumbnail" },
  { id: "char", name: "Char Consistency", sub: "Batch from refs", group: G.con, ico: "👤", col: "#e6e3ff", kind: "char" },
  { id: "avatar", name: "Avatar Video", sub: "Scene-chained speaking", group: G.con, ico: "🧑", col: "#e6e3ff", kind: "generic", input: "Scene script" },
  { id: "stt", name: "Speech to Text", sub: "Gemini transcription", group: G.aud, ico: "🎙", col: "#dcf7e8", kind: "generic", input: "Public audio URL" },
  { id: "niche", name: "Niche Finder", sub: "YouTube research", group: G.yt, ico: "🔍", col: "#ffe3e3", kind: "generic", input: "Seed keyword" },
  { id: "seo", name: "SEO Generator", sub: "Title + tags", group: G.yt, ico: "📄", col: "#ffe3e3", kind: "generic", input: "Video topic" },
  { id: "chan", name: "Channel Analyzer", sub: "Stats + videos", group: G.yt, ico: "📈", col: "#ffe3e3", kind: "generic", input: "Channel URL or @handle" },
  { id: "vbd", name: "Video Breakdown", sub: "Full metadata", group: G.yt, ico: "🎞", col: "#ffe3e3", kind: "generic", input: "Video URL" },
  { id: "tdl", name: "Thumbnail Downloader", sub: "All resolutions", group: G.yt, ico: "▭", col: "#ffe3e3", kind: "generic", input: "YouTube video URL" },
  { id: "dl", name: "All-in-One Downloader", sub: "YT, TikTok, IG…", group: G.yt, ico: "⬇", col: "#ffe3e3", kind: "generic", input: "Video URL" },
  { id: "svid", name: "Stock Videos", sub: "Video search", group: G.stk, ico: "🖼", col: "#e6e3ff", kind: "generic", input: "Search stock videos" },
  { id: "simg", name: "Stock Images", sub: "Image search", group: G.stk, ico: "🖼", col: "#e6e3ff", kind: "generic", input: "Search stock images" },
  { id: "voice", name: "OmniVoice", sub: "Text to speech", group: G.voi, ico: "🎧", col: "#e6e3ff", kind: "generic", input: "Text to convert" },
];
const GROUPS = Object.values(G);

type Char = { id: number; name: string; desc: string; img?: string; hue: number };
type Me = { id: string; name: string; username: string; balance: number; daily_limit: number; daily_used: number; daily_left: number; expires_at: string; package: string; bulk_limit: number; is_trial: boolean; maintenance: { on: boolean; message: string } };
type Job = {
  id: number;
  kind: string;
  prompt: string;
  progress: number;
  hue: number;
  sel: boolean;
  model: string;
  n: number;
  fail: boolean;
  refunded: boolean;
  at: number;
  edit?: string;
  url?: string;
  errorMsg?: string;
  aspect?: string;
  res?: string;
  dur?: string;
  isImage?: boolean;
};

const hue = (s: string) => [...s].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
const grad = (h: number) => `linear-gradient(135deg,hsl(${h} 60% 40%),hsl(${(h + 60) % 360} 60% 28%))`;

function Upload({ label, value, onChange }: { label: string; value?: string; onChange: (u?: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (<div><label>{label}</label>
    <div className="drop" onClick={() => ref.current?.click()}>{value ? <img src={value} alt="" /> : "Click to upload an image"}</div>
    <input ref={ref} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; onChange(f ? URL.createObjectURL(f) : undefined); }} />
    {value && <button className="ghost" style={{ marginTop: 6 }} onClick={() => onChange(undefined)}>Remove</button>}</div>);
}

function FeaturedVideo({ src }: { src: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(true); const [muted, setMuted] = useState(true);
  useEffect(() => {
    const v = ref.current; if (!v) return; v.muted = true; v.play().catch(() => setPlaying(false));
  }, []);
  const toggle = () => { const v = ref.current; if (v) { if (v.paused) v.play().catch(() => {}); else v.pause(); } };
  const mute = () => { const v = ref.current; if (v) { v.muted = !v.muted; setMuted(v.muted); } };
  return (<>
    <video ref={ref} className="fvideo" src={src} autoPlay muted loop playsInline preload="metadata" aria-label="AI Video Generation preview" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />
    <span className="fv-shade" />
    <div className="vc"><button type="button" onClick={toggle} aria-label={playing ? "Pause video" : "Play video"}>{playing ? "❚❚" : "▶"}</button>
      <button type="button" onClick={mute} aria-label={muted ? "Unmute video" : "Mute video"}>{muted ? "🔇" : "🔊"}</button></div>
  </>);
}

function ProfileMenu({ me, onGo, onOut }: { me: Me | null; onGo: (p: string) => void; onOut: () => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  const used = me?.daily_used ?? 0, lim = me?.daily_limit ?? 0, pct = lim ? Math.min(100, (used / lim) * 100) : 0;
  const go = (p: string) => { setOpen(false); onGo(p); };
  return (<div className="pm" ref={box}>
    <button type="button" className="uid" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><span className="av">P</span><b>PROFILE ID</b><span aria-hidden="true">▾</span></button>
    {open && <div className="pm-list" role="menu">
      <div className="pm-cr"><div className="pm-row"><span>{me?.name ?? "Account"}</span><b>{me?.balance ?? 0} credits left</b></div><div className="bar"><i style={{ width: pct + "%" }} /></div>
        <div className="pm-row"><small>Today {used} / {lim}</small><small>{me?.daily_left ?? 0} usable today</small></div>
        <div className="pm-row"><small>Resets 12:00 AM PKT</small><small>{me ? "Until " + new Date(me.expires_at).toLocaleDateString("en-GB", { timeZone: "Asia/Karachi", day: "2-digit", month: "short" }) : ""}</small></div></div>
      <button type="button" role="menuitem" onClick={() => go("history")}><span aria-hidden="true">🕘</span><span>Generation History<small>Kept for 48 hours</small></span></button>
      <button type="button" role="menuitem" onClick={() => go("plans")}><span aria-hidden="true">⚡</span><span>Upgrade Plans</span></button>
      <hr />
      <button type="button" role="menuitem" onClick={() => { setOpen(false); onOut(); }}><span aria-hidden="true">↪</span><span>Sign Out</span></button>
    </div>}
  </div>);
}

function ModelDropdown({ models, value, onChange, unit = "video", dark = false }: { models: { name: string; credits: number; note: string }[]; value: string; onChange: (v: string) => void; unit?: string; dark?: boolean }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  const selected = models.find((m) => m.name === value) ?? models[0];
  return (<div className="dd" ref={box} style={{ width: "100%" }}>
    <button
      type="button"
      className="dd-btn"
      style={{
        width: "100%",
        height: 42,
        padding: "0 14px",
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        fontSize: 13.5,
        fontWeight: 400,
        borderRadius: 8,
        border: dark ? "1px solid #2e333d" : "1px solid #e2e8f0",
        background: dark ? "#161920" : "#f8fafc",
        color: "var(--ink)",
      }}
      aria-haspopup="listbox"
      aria-expanded={open}
      onClick={() => setOpen(!open)}
    >
      <span>
        <span style={{ fontWeight: 500 }}>{selected.name}</span>{" "}
        <span style={{ color: "var(--mute)" }}>({selected.credits} credits)</span>
      </span>
      <span style={{ color: "var(--mute)", fontSize: 12 }} aria-hidden="true">▾</span>
    </button>
    {open && <ul className="dd-list" role="listbox" style={{ width: "100%", borderRadius: 10 }}>{models.map((m) => <li key={m.name} role="option" aria-selected={m.name === value}>
      <button type="button" className={m.name === value ? "on" : ""} onClick={() => { onChange(m.name); setOpen(false); }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", width: "100%" }}>
          <span style={{ fontWeight: 500 }}>{m.name}</span>
          <span style={{ fontSize: 12, color: "var(--blue)" }}>{m.credits} credits / {unit}</span>
        </div>
        <span>{m.note}</span>
      </button></li>)}</ul>}
  </div>);
}

export default function Studio() {
  const [page, setPage] = useState("home");
  const [dark, setDark] = useState(false); const [slim, setSlim] = useState(false);
  const [chars, setChars] = useState<Char[]>([]); const [jobs, setJobs] = useState<Job[]>([]);
  const [me, setMe] = useState<Me | null>(null); const credits = me?.balance ?? 0; const [picked, setPicked] = useState<number[]>([]);
  const [cName, setCName] = useState(""); const [cDesc, setCDesc] = useState(""); const [cImg, setCImg] = useState<string>();
  const [prompt, setPrompt] = useState(""); const [start, setStart] = useState<string>(); const [end, setEnd] = useState<string>();
  const [bulk, setBulk] = useState(""); const [model, setModel] = useState(""); const [nextNo, setNextNo] = useState(1);
  const [zipping, setZipping] = useState(false);
  const [downloadingAll, setDownloadingAll] = useState(false);
  const [retryingAll, setRetryingAll] = useState(false);
  const [nameMode, setNameMode] = useState<"" | "prompt" | "seq">("prompt");
  const [session, setSession] = useState(true); const [loaded, setLoaded] = useState(false); const [now, setNow] = useState(0);
  const [aspect, setAspect] = useState("16:9"); const [res, setRes] = useState("720p"); const [dur, setDur] = useState("10");

  // Track which jobs have already started their real backend generation request
  const startedRef = useRef<Set<number>>(new Set());

  // Process max 5 jobs concurrently against the real generation backend
  useEffect(() => {
    const pending = jobs.filter((j) => j.progress < 100 && !j.fail);
    if (!pending.length) return;

    const activeSlice = pending.slice(0, BATCH_CONCURRENCY);

    for (const job of activeSlice) {
      if (startedRef.current.has(job.id)) continue;
      startedRef.current.add(job.id);

      (async () => {
        try {
          const response = await fetch("/api/generate/run", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              prompt: job.prompt,
              model: job.model,
              kind: job.kind,
              aspect: job.aspect ?? "16:9",
              resolution: job.res ?? "720p",
              duration: job.dur ?? "10",
            }),
          });

          const data = await response.json().catch(() => ({}));
          const mediaUrl = data.url || data.videoUrl || data.video_url || data.output || data.imageUrl;

          if (!response.ok || !mediaUrl) {
            setJobs((js) =>
              js.map((x) =>
                x.id === job.id
                  ? {
                      ...x,
                      progress: 100,
                      fail: true,
                      errorMsg: data.error || "Generation failed on server.",
                    }
                  : x
              )
            );
            return;
          }

          setJobs((js) =>
            js.map((x) =>
              x.id === job.id
                ? {
                    ...x,
                    progress: 100,
                    fail: false,
                    url: mediaUrl,
                  }
                : x
            )
          );
        } catch {
          setJobs((js) =>
            js.map((x) =>
              x.id === job.id
                ? {
                    ...x,
                    progress: 100,
                    fail: true,
                    errorMsg: "Network error while generating media.",
                  }
                : x
            )
          );
        }
      })();
    }

    // Smooth visual progress bar while waiting for the API response (caps at 92% until done)
    const timer = setInterval(() => {
      setJobs((js) => {
        const runningIds = new Set(
          js
            .filter((j) => j.progress < 100 && !j.fail)
            .slice(0, BATCH_CONCURRENCY)
            .map((j) => j.id)
        );
        if (!runningIds.size) return js;
        return js.map((j) =>
          runningIds.has(j.id) && j.progress < 92
            ? { ...j, progress: Math.min(92, j.progress + 3 + Math.random() * 5) }
            : j
        );
      });
    }, 800);

    return () => clearInterval(timer);
  }, [jobs]);

  useEffect(() => { document.documentElement.dataset.dark = dark ? "1" : "0"; }, [dark]);
  useEffect(() => {
    fetch("/api/auth/me").then(async (r) => {
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.must_change_password) location.href = "/login"; else setMe(d);
    }).catch(() => {});
  }, []);
  const storeKey = me ? `${STORE_KEY}:${me.id}` : "";
  useEffect(() => {
    if (!storeKey) return;
    try {
      const d = JSON.parse(localStorage.getItem(storeKey) ?? "null"); const t = Date.now();
      if (d) { setJobs((d.jobs ?? []).filter((j: Job) => t - j.at < RETENTION)); setNextNo(d.nextNo ?? 1); }
    } catch {}
    setNow(Date.now()); setLoaded(true);
  }, [storeKey]);
  useEffect(() => {
    if (!loaded || !storeKey) return;
    try { localStorage.setItem(storeKey, JSON.stringify({ jobs, nextNo })); } catch {}
  }, [jobs, nextNo, loaded, storeKey]);
  useEffect(() => {
    const t = setInterval(() => { const n = Date.now(); setNow(n); setJobs((js) => js.some((j) => n - j.at >= RETENTION) ? js.filter((j) => n - j.at < RETENTION) : js); }, 60000);
    return () => clearInterval(t);
  }, []);

  const tool = T.find((t) => t.id === page);
  const isImageTool = tool?.group === G.img;
  const models = isImageTool ? MODELS.image : MODELS.video;
  const selectedModelObj = models.find((m) => m.name === model) ?? models[0];
  const curModel = selectedModelObj.name;
  const modelCredits = selectedModelObj.credits;

  const showModel = tool?.kind === "video" || tool?.kind === "bulk" || tool?.group === G.img || ["ext", "ugc", "avatar"].includes(tool?.id ?? "");
  const running = jobs.filter((j) => j.progress < 100 && !j.fail).length;

  const parsedBulk = parsePromptLines(bulk, nextNo);
  const parsedVideo = parsePromptLines(prompt, nextNo);

  const isDone = (j: Job) => j.progress >= 100 && !j.fail && Boolean(j.url);
  const ordered = [...jobs].sort((a, b) => a.n - b.n);
  const doneList = ordered.filter(isDone);
  const failedList = ordered.filter((j) => j.progress >= 100 && j.fail);
  const chosen = doneList.filter((j) => j.sel);
  const dlList = chosen.length ? chosen : doneList;

  const pendingIds = ordered.filter((j) => j.progress < 100 && !j.fail).map((j) => j.id);
  const activeBatchSet = new Set(pendingIds.slice(0, BATCH_CONCURRENCY));

  const nameFor = (j: Job) => {
    const ext = j.isImage ? "png" : EXT;
    return fileName(nameMode === "seq" ? dlList.indexOf(j) + 1 : j.n, ext);
  };

  const downloadZip = async () => {
    if (!nameMode || !dlList.length) return;
    setZipping(true);
    try {
      const files = await Promise.all(dlList.map(async (j) => ({ name: nameFor(j), data: await getAsset(j) })));
      save(makeZip(files), "omnistudio-videos.zip");
    } catch (err) {
      alert(err instanceof Error ? err.message : "Could not download ZIP.");
    } finally {
      setZipping(false);
    }
  };

  const downloadAllDirect = async () => {
    if (!nameMode || !dlList.length) return;
    setDownloadingAll(true);
    try {
      for (const j of dlList) {
        const data = await getAsset(j);
        const mime = j.isImage ? "image/png" : "video/mp4";
        save(new Blob([data as BlobPart], { type: mime }), nameFor(j));
        await new Promise((r) => setTimeout(r, 300));
      }
    } catch (err) {
      alert(err instanceof Error ? err.message : "Could not download all files.");
    } finally {
      setDownloadingAll(false);
    }
  };

  const downloadOne = async (j: Job) => {
    if (!nameMode) return;
    try {
      const data = await getAsset(j);
      const mime = j.isImage ? "image/png" : "video/mp4";
      save(new Blob([data as BlobPart], { type: mime }), nameFor(j));
    } catch (err) {
      alert(err instanceof Error ? err.message : "Could not download file.");
    }
  };

  const charge = async (count: number, kind: string, modelName: string = curModel): Promise<boolean> => {
    try {
      const r = await fetch("/api/generate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ count, kind, model: modelName }) });
      const d = await r.json().catch(() => ({}));
      if (r.status === 401) { location.href = "/login"; return false; }
      if (!r.ok) {
        alert(d.error ?? "Could not start generation");
        if (typeof d.balance === "number") setMe((m) => m ? { ...m, balance: d.balance, daily_left: d.daily_left ?? m.daily_left } : m);
        return false;
      }
      setMe((m) => m ? { ...m, balance: d.balance, daily_used: d.daily_used, daily_left: d.daily_left } : m);
      return true;
    } catch { alert("Network error. Please try again."); return false; }
  };

  const logout = async () => { await fetch("/api/auth/logout", { method: "POST" }); location.href = "/login"; };

  const regenerate = async (j: Job) => {
    const p = (j.edit ?? j.prompt).trim();
    if (!p) return;
    if (!(await charge(1, "regenerate", j.model))) return;
    startedRef.current.delete(j.id);
    setJobs((js) =>
      js.map((x) =>
        x.id === j.id
          ? {
              ...x,
              prompt: p,
              edit: undefined,
              progress: 0,
              fail: DEMO ? DEMO_FAIL.test(p) : false,
              errorMsg: undefined,
              url: undefined,
              refunded: false,
              hue: hue(p),
            }
          : x
      )
    );
  };

  const regenerateAllFailed = async () => {
    if (!failedList.length) return;
    setRetryingAll(true);
    try {
      if (!(await charge(failedList.length, "regenerate_bulk", failedList[0].model))) return;
      const failIds = new Set(failedList.map((f) => f.id));
      failedList.forEach((f) => startedRef.current.delete(f.id));
      setJobs((js) =>
        js.map((x) => {
          if (!failIds.has(x.id)) return x;
          const p = (x.edit ?? x.prompt).trim() || x.prompt;
          return {
            ...x,
            prompt: p,
            edit: undefined,
            progress: 0,
            fail: DEMO ? DEMO_FAIL.test(p) : false,
            errorMsg: undefined,
            url: undefined,
            refunded: false,
            hue: hue(p),
          };
        })
      );
    } finally {
      setRetryingAll(false);
    }
  };

  const go = (id: string) => { setPage(id); setPrompt(""); };

  const addJobs = async (items: { n: number; prompt: string }[], kind: string) => {
    if (!items.length) return;
    if (!(await charge(items.length, kind))) return;
    const b = Date.now();
    const highestN = items.reduce((max, item) => Math.max(max, item.n), nextNo - 1);
    setJobs((js) => [
      ...js,
      ...items.map((item, i) => ({
        id: b + i,
        n: item.n,
        at: b,
        kind,
        prompt: item.prompt,
        progress: 0,
        hue: hue(item.prompt),
        sel: false,
        model: curModel,
        fail: DEMO ? DEMO_FAIL.test(item.prompt) : false,
        refunded: false,
        aspect,
        res,
        dur,
        isImage: isImageTool,
      })),
    ]);
    setNextNo(highestN + 1);
    setPage("jobs");
  };

  // Competitor-matched sleek field styles
  const sleekSelectStyle: React.CSSProperties = {
    width: "100%",
    height: 42,
    padding: "0 14px",
    fontSize: 13.5,
    fontWeight: 400,
    borderRadius: 8,
    border: dark ? "1px solid #2e333d" : "1px solid #e2e8f0",
    background: dark ? "#161920" : "#f8fafc",
    color: "var(--ink)",
    boxSizing: "border-box",
    outline: "none",
  };

  const sleekLabelStyle: React.CSSProperties = {
    display: "block",
    marginBottom: 6,
    fontWeight: 500,
    fontSize: 13,
    color: dark ? "#94a3b8" : "#64748b",
  };

  const competitorCardStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: 16,
    padding: "24px 28px",
    borderRadius: 16,
    background: dark ? "#111318" : "#ffffff",
    border: dark ? "1px solid #232730" : "1px solid #e2e8f0",
    boxShadow: dark ? "0 8px 30px rgba(0,0,0,0.35)" : "0 4px 24px rgba(15, 23, 42, 0.06)",
  };

  const Picker = () => (
    <div>
      <label style={sleekLabelStyle}>Characters in this scene</label>
      {chars.length === 0 && <span style={{ color: "var(--mute)", fontSize: 12.5 }}>No characters yet. Add some in Char Consistency.</span>}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {chars.map((c) => (
          <button type="button" key={c.id} className={"chip" + (picked.includes(c.id) ? " on" : "")} onClick={() => setPicked((p) => p.includes(c.id) ? p.filter((x) => x !== c.id) : [...p, c.id])}>
            {c.name}
          </button>
        ))}
      </div>
    </div>
  );

  const Opts = () => (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div>
        <label style={sleekLabelStyle}>Aspect Ratio</label>
        <select style={sleekSelectStyle} value={aspect} onChange={(e) => setAspect(e.target.value)}>
          <option value="16:9">Landscape 16:9</option>
          <option value="9:16">Portrait 9:16</option>
          <option value="1:1">Square 1:1</option>
        </select>
      </div>
      <div>
        <label style={sleekLabelStyle}>Resolution</label>
        <select style={sleekSelectStyle} value={res} onChange={(e) => setRes(e.target.value)}>
          <option value="720p">720p HD</option>
          <option value="1080p">1080p Full HD</option>
        </select>
      </div>
      {!isImageTool && (
        <div>
          <label style={sleekLabelStyle}>Duration</label>
          <select style={sleekSelectStyle} value={dur} onChange={(e) => setDur(e.target.value)}>
            <option value="8">8 seconds</option>
            <option value="10">10 seconds</option>
            <option value="15">15 seconds</option>
          </select>
        </div>
      )}
    </div>
  );

  const ModelPicker = () => (
    <div>
      <label style={sleekLabelStyle}>Model</label>
      <ModelDropdown models={models} value={curModel} onChange={setModel} unit={isImageTool ? "image" : "video"} dark={dark} />
    </div>
  );

  const Out = () => <div className="card"><h3>Output</h3><div className="empty">Nothing generated yet<br />Your creation will appear in My Jobs</div></div>;

  const nav = (id: string, label: string, sub?: string, ico?: string, extra?: React.ReactNode) =>
    <button key={id} className={"nav" + (page === id ? " on" : "")} onClick={() => go(id)} title={label}>
      <span>{ico ?? "▢"}</span>{!slim && <span style={{ flex: 1 }}>{label}{sub && <small>{sub}</small>}</span>}{!slim && extra}</button>;

  const hist = [...jobs].sort((a, b) => b.at - a.at);
  if (!me) return (<div className="so">Loading...</div>);
  if (!session) return (<div className="so"><div className="card"><h1>Signed out</h1><p className="sub">Your session has ended.</p><button className="go" onClick={() => setSession(true)}>Sign in again</button></div></div>);

  return (<div data-dark={dark ? 1 : 0} style={{ fontFamily: "'Inter', 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", letterSpacing: "-0.01em" }}>
    <div className="banner">★ New tools added: <b>UGC Video</b> &amp; more — <a href="#">Explore all tools</a> · Upgrade your plan — <a href="#">See pricing →</a></div>
    <div className="app" style={{ ["--sw" as string]: slim ? "64px" : "186px" }}>
      <aside className="side">
        {!slim && <div className="brand">OmniStudio<small>.TECH</small></div>}
        {nav("home", "Home", undefined, "⌂")}{nav("jobs", "My Jobs", undefined, "▭", running > 0 && <small style={{ color: "var(--green)" }}>● {running}</small>)}
        {GROUPS.map((g) => <div key={g}>{!slim && <span className="pill">{g.toUpperCase()}</span>}
          {T.filter((t) => t.group === g).map((t) => nav(t.id, t.name, g === G.stk || g === G.voi ? t.sub : undefined, t.ico))}</div>)}
        {!slim && <div className="ref">Referral<small style={{ display: "block", color: "var(--mute)", fontWeight: 400 }}>Earn commission</small></div>}
        <button className="nav" style={{ marginTop: 8 }} onClick={() => setSlim(!slim)}>‹ {!slim && "Collapse sidebar"}</button>
      </aside>
      <div>
        <div className="top"><b>{TITLES[page] ?? tool?.name}</b>
          <span className="on">● Online</span><button className="btn g">Referrals</button>
          <button className="btn" onClick={() => setDark(!dark)}>{dark ? "☀" : "☾"}</button>
          <ProfileMenu me={me} onGo={go} onOut={logout} /></div>
        <main className="main">
          {me.maintenance?.on && <div className="card warn" role="status"><b>Maintenance</b>{me.maintenance.message}</div>}
          {new Date(me.expires_at).getTime() - Date.now() < 3 * 864e5 && <div className="card warn" role="status"><b>{me.is_trial ? "Your free trial ends soon" : "Your package ends soon"}</b>Valid until {new Date(me.expires_at).toLocaleDateString("en-GB", { timeZone: "Asia/Karachi", day: "2-digit", month: "short", year: "numeric" })}. <a href={"https://wa.me/923497845690?text=" + encodeURIComponent("Hi, I want to renew my OmniStudio account " + me.username)} target="_blank" rel="noopener noreferrer" style={{ color: "var(--blue)" }}>Renew on WhatsApp</a></div>}

          {page === "home" && <>
            <div className="hero"><i>✦ AI STUDIO</i><h1>Create Without Limits</h1><p>Generate stunning images and cinematic videos powered by Google&apos;s latest AI models</p>
              <button className="hb p" onClick={() => go("vgen")}>Generate Video</button><button className="hb" onClick={() => go("single")}>Generate Image</button></div>
            <h2>Featured Creations<small>See what&apos;s possible with OmniStudio AI</small></h2>
            <div className="feat">{([["AI Video Generation", "VIDEO", 20, "big"], ["ChatGPT 2.0", "VIDEO", 260, ""], ["Portrait AI", "IMAGE", 30, ""], ["Fantasy Art", "IMAGE", 15, ""], ["Sports Scene", "VIDEO", 130, ""]] as [string, string, number, string][])
              .map(([n, k, h, c]) => <div key={n} className={c + (n === "AI Video Generation" ? " fvid" : "")} style={n === "AI Video Generation" ? undefined : { background: grad(h) }}>
                {n === "AI Video Generation" && <FeaturedVideo src={FEATURED_VIDEO} />}
                <span className="lab"><b>{k}</b>{n}</span></div>)}</div>
            <div className="two"><button className="link" onClick={() => go("plans")}><span className="ico" style={{ background: "#e6efff" }}>⚡</span><span><b>Upgrade Plan</b><br /><small style={{ color: "var(--mute)" }}>Unlock higher limits and exclusive features</small></span></button>
              <button className="link" onClick={() => go("history")}><span className="ico" style={{ background: "#dcf7e8" }}>🕘</span><span><b>Generation History</b><br /><small style={{ color: "var(--mute)" }}>Kept for 48 hours, then deleted automatically</small></span></button></div>
            <h2>All AI Tools</h2>
            <div className="tools">{T.map((t) => <button key={t.id} className="tool" onClick={() => go(t.id)}><span className="ico" style={{ background: t.col }}>{t.ico}</span><span><b>{t.name}</b><span>{t.sub}</span></span></button>)}</div></>}

          {tool?.kind === "char" && <><h1>{tool.name}</h1><p className="sub">Describe a character once, then reuse them in every scene.</p>
            <div className="split"><div className="card"><h3>New character</h3>
              <label>Name</label><input value={cName} onChange={(e) => setCName(e.target.value)} />
              <label>Description</label><textarea value={cDesc} onChange={(e) => setCDesc(e.target.value)} placeholder="Tall lighthouse keeper, grey beard, yellow raincoat" />
              <Upload label="Reference image (optional)" value={cImg} onChange={setCImg} />
              <button className="go" disabled={!cName.trim()} onClick={() => { setChars((c) => [...c, { id: Date.now(), name: cName.trim(), desc: cDesc, img: cImg, hue: hue(cName) }]); setCName(""); setCDesc(""); setCImg(undefined); }}>Create character</button></div>
              <div className="card"><h3>Your characters ({chars.length})</h3>{chars.length === 0 ? <div className="empty">No characters yet</div> :
                <div className="grid">{chars.map((c) => <div className="item" key={c.id}><div className="thumb" style={{ background: c.img ? `url(${c.img}) center/cover` : grad(c.hue) }}>{!c.img && c.name[0]}</div>
                  <div className="t">{c.name}<div>{c.desc || "No description"}</div></div></div>)}</div>}</div></div></>}

          {tool?.kind === "video" && (
            <div style={{ width: "100%", maxWidth: 1020, margin: "0 auto", padding: "12px 24px", boxSizing: "border-box" }}>
              <h1 style={{ fontSize: 28, fontWeight: 700, letterSpacing: "-0.02em", marginBottom: 4 }}>{tool.name}</h1>
              <p className="sub" style={{ fontSize: 13.5, marginBottom: 20 }}>Cost: {modelCredits} credits per generated video ({curModel}).</p>
              <div style={competitorCardStyle}>
                {ModelPicker()}
                {Opts()}
                {Picker()}
                <div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                    <label style={{ ...sleekLabelStyle, marginBottom: 0 }}>Prompts (one per line)</label>
                    <span style={{ color: "var(--mute)", fontSize: 12.5 }}>
                      {parsedVideo.length} / 100 prompts
                    </span>
                  </div>
                  <textarea
                    style={{
                      width: "100%",
                      minHeight: 220,
                      boxSizing: "border-box",
                      resize: "vertical",
                      padding: "14px 16px",
                      fontSize: 13.5,
                      fontWeight: 400,
                      lineHeight: 1.6,
                      borderRadius: 10,
                      border: "1.5px solid #2563eb",
                      background: dark ? "#161920" : "#ffffff",
                      color: "var(--ink)",
                      outline: "none",
                    }}
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    placeholder={"Enter one prompt per line.\n\nExample:\nA sunrise over a quiet mountain lake.\nA fox walks through the morning mist."}
                  />
                  <div style={{ fontSize: 12, color: "var(--mute)", marginTop: 6 }}>
                    One prompt per line. Empty lines are ignored.
                  </div>
                </div>
                <div className="row">
                  <Upload label="Start frame (optional)" value={start} onChange={setStart} />
                  <Upload label="End frame (optional)" value={end} onChange={setEnd} />
                </div>
                <button
                  className="go"
                  style={{
                    width: "100%",
                    height: 46,
                    fontSize: 14,
                    fontWeight: 600,
                    borderRadius: 10,
                    background: "#1d63ed",
                    border: "none",
                    marginTop: 4,
                  }}
                  disabled={!parsedVideo.length || parsedVideo.length > 100}
                  onClick={() => { addJobs(parsedVideo, tool.name); setPrompt(""); }}
                >
                  {parsedVideo.length > 1 ? `⚡ Start All Generations` : `⚡ Generate Video`}
                </button>
              </div>
            </div>
          )}

          {tool?.kind === "bulk" && (
            <div style={{ width: "100%", maxWidth: 1020, margin: "0 auto", padding: "12px 24px", boxSizing: "border-box" }}>
              <h1 style={{ fontSize: 28, fontWeight: 700, letterSpacing: "-0.02em", marginBottom: 4 }}>{tool.name === "Batch Video" ? "Batch Video Generation" : tool.name}</h1>
              <p className="sub" style={{ fontSize: 13.5, marginBottom: 20 }}>Paste unlimited video prompts (one per line)</p>
              <div style={competitorCardStyle}>
                {ModelPicker()}
                {Opts()}
                {Picker()}
                <div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                    <label style={{ ...sleekLabelStyle, marginBottom: 0 }}>Prompts (one per line)</label>
                    <span style={{ color: "var(--mute)", fontSize: 12.5 }}>
                      {parsedBulk.length} / 100 prompts
                    </span>
                  </div>
                  <textarea
                    style={{
                      width: "100%",
                      minHeight: 270,
                      boxSizing: "border-box",
                      resize: "vertical",
                      padding: "14px 16px",
                      fontSize: 13.5,
                      fontWeight: 400,
                      lineHeight: 1.6,
                      borderRadius: 10,
                      border: "1.5px solid #2563eb",
                      background: dark ? "#161920" : "#ffffff",
                      color: "var(--ink)",
                      overflowWrap: "break-word",
                      outline: "none",
                    }}
                    value={bulk}
                    placeholder={"Enter one prompt per line.\n\nExample:\nA sunrise over a quiet mountain lake.\nA fox walks through the morning mist."}
                    onChange={(e) => setBulk(e.target.value)}
                  />
                  <div style={{ fontSize: 12, color: "var(--mute)", marginTop: 6 }}>
                    One prompt per line. Empty lines are ignored.
                  </div>
                </div>
                <button
                  className="go"
                  style={{
                    width: "100%",
                    height: 46,
                    fontSize: 14,
                    fontWeight: 600,
                    borderRadius: 10,
                    background: "#1d63ed",
                    border: "none",
                    marginTop: 4,
                  }}
                  disabled={!parsedBulk.length || parsedBulk.length > 100}
                  onClick={() => { addJobs(parsedBulk, tool.name); setBulk(""); }}
                >
                  {parsedBulk.length > 100
                    ? "Maximum 100 prompts allowed"
                    : "⚡ Start All Generations"}
                </button>
              </div>
            </div>
          )}

          {tool?.kind === "generic" && <><h1>{tool.name}</h1><p className="sub">{tool.sub}</p>
            <div className="split"><div>{showModel && ModelPicker()}<div className="card"><h3>Configuration</h3><label>{tool.input}</label><textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} />
              <button className="go" disabled={!prompt.trim()} onClick={() => { addJobs([{ n: nextNo, prompt: prompt.trim() }], tool.name); setPrompt(""); }}>Run</button></div></div>{Out()}</div></>}

          {page === "history" && <>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
              <div>
                <h1>Generation History</h1>
                <p className="sub">Your generations are kept for 48 hours, then deleted automatically.</p>
              </div>
              <button className="ghost" style={{ height: 38, fontWeight: 600 }} onClick={() => go("jobs")}>← Back to My Jobs</button>
            </div>
            {hist.length === 0 ? <div className="empty">No generations in the last 48 hours</div> : <div className="card" style={{ padding: 0 }}>{hist.map((j) => { const st = j.progress < 100 ? "Running" : j.fail ? "Failed" : "Ready"; return <div className="hrow" key={j.id}>
              <div className="hth" style={{ background: grad(j.hue) }} /><div className="hmain"><b>Video {j.n}</b> · {j.model}<div className="hp">{j.prompt}</div></div>
              <div className="hmeta"><span className={"st " + st}>{st}</span><small>Deletes in {leftLabel(j.at + RETENTION - now)}</small></div>
              <button className="ghost" onClick={() => setJobs((js) => js.filter((x) => x.id !== j.id))}>Delete</button></div>; })}</div>}
            {hist.length > 0 && <div className="bar2"><button className="ghost" onClick={() => { setJobs([]); setNextNo(1); }}>Delete all history</button></div>}</>}

          {page === "plans" && <><h1>Choose Your Plan</h1><p className="sub">Unlock the full power of AI content generation with a plan that fits your needs.</p>
            <div className="card" style={{ padding: "10px 14px", fontSize: 13 }}>Your package: <b>{me?.package ?? "-"}</b> · {credits} credits left</div>
            <div className="pgrid">{PLANS.map((p) => <div key={p.id} className={"pcard" + (p.hot ? " hot" : "")}>
              <div className="ptitle"><b>{p.name}</b>{p.badges.map((x) => <span key={x} className="pb">{x}</span>)}</div>
              <small className="ptag">{p.tag}</small>
              <div className="pprice">PKR {p.price}<small>per month</small></div>
              <a className={"pcta" + (p.hot ? " blue" : "")} href={"https://wa.me/923497845690?text=" + encodeURIComponent(`Hi, I want the ${p.name} plan (PKR ${p.price}/month) on OmniStudio.`)} target="_blank" rel="noopener noreferrer">Get {p.name}</a>
              <ul className="pfeat"><li>{p.credits.toLocaleString("en-US")} Monthly Credits</li><li>Upto {Math.floor(p.credits / JOB_COST).toLocaleString("en-US")} Scenes / Month</li>
                <li>Upto {Math.floor(p.credits / JOB_COST).toLocaleString("en-US")} Images / Month</li><li>{p.bulk} Bulk Videos at a time</li>{p.features.map((f) => <li key={f}>{f}</li>)}</ul>
              <div className="pbox"><div className="pbh">MODELS</div>
                {[...MODELS.video.slice(0, 3).map((m) => [m.name, `${m.credits} credits / video`]), ...MODELS.image.slice(0, 2).map((m) => [m.name, `${m.credits} credits / image`])].map(([n, t]) =>
                  <div className="pbr" key={n}><span>{n}</span><em>{t}</em></div>)}</div></div>)}</div>
            <p className="hint">Prices and credits are sample values, edit PLANS in the code. Failed generations are refunded automatically.</p></>}

          {page === "jobs" && <><h1>My Jobs</h1><p className="sub">{running} running · {doneList.length} finished{failedList.length > 0 && ` · ${failedList.length} failed`}</p>
            <div className="card">
              <h3>Download Files</h3>
              <fieldset className="fs">
                <legend>File naming format</legend>
                <label className="opt" style={{ padding: "6px 0" }}>
                  <input type="radio" name="nm" checked={nameMode === "prompt"} onChange={() => setNameMode("prompt")} />
                  <span><b>By prompt number</b></span>
                </label>
                <label className="opt" style={{ padding: "6px 0" }}>
                  <input type="radio" name="nm" checked={nameMode === "seq"} onChange={() => setNameMode("seq")} />
                  <span><b>By video sequence</b></span>
                </label>
              </fieldset>
              <div className="bar2" style={{ marginTop: 14, flexWrap: "wrap", gap: 8 }}>
                <button className="go" style={{ marginTop: 0 }} disabled={!nameMode || !dlList.length || zipping} onClick={downloadZip}>
                  {zipping ? "Preparing ZIP..." : `Download ZIP (${dlList.length})`}
                </button>
                <button className="ghost" style={{ height: 38, fontWeight: 600 }} disabled={!nameMode || !dlList.length || downloadingAll} onClick={downloadAllDirect}>
                  {downloadingAll ? "Downloading..." : `Download All (${dlList.length})`}
                </button>
                <button
                  className="ghost"
                  style={{
                    height: 38,
                    fontWeight: 600,
                    color: failedList.length > 0 ? "#e5484d" : undefined,
                    borderColor: failedList.length > 0 ? "#e5484d" : undefined,
                  }}
                  disabled={!failedList.length || retryingAll}
                  onClick={regenerateAllFailed}
                >
                  {retryingAll ? "Retrying..." : `↻ Retry Failed (${failedList.length})`}
                </button>
                <button
                  className="ghost"
                  style={{ height: 38, fontWeight: 600 }}
                  onClick={() => go("history")}
                >
                  🕘 History (48h)
                </button>
                <button className="ghost" onClick={() => setJobs((j) => j.map((x) => ({ ...x, sel: true })))}>Select all</button>
                <button className="ghost" onClick={() => setJobs((j) => j.map((x) => ({ ...x, sel: false })))}>Deselect all</button>
                <button className="ghost" onClick={() => { setJobs([]); setNextNo(1); }}>Clear all</button>
              </div>
            </div>
            {jobs.length === 0 ? <div className="empty">No jobs yet</div> : <div className="grid">{ordered.map((j) => {
              const failed = j.progress >= 100 && j.fail;
              const isQueued = j.progress < 100 && !activeBatchSet.has(j.id);
              return (
                <div
                  className="item"
                  key={j.id}
                  style={failed ? { border: "1.5px solid #e5484d", background: "rgba(229, 72, 77, 0.06)" } : undefined}
                >
                  <div
                    className="thumb"
                    style={{
                      background: failed ? "#dc2626" : grad(j.hue),
                      opacity: j.progress < 100 ? (isQueued ? 0.35 : 0.65) : 1,
                    }}
                  >
                    {isDone(j) && j.url && !j.isImage ? (
                      <video
                        src={j.url}
                        muted
                        loop
                        playsInline
                        onMouseEnter={(e) => e.currentTarget.play().catch(() => {})}
                        onMouseLeave={(e) => e.currentTarget.pause()}
                        style={{ width: "100%", height: "100%", objectFit: "cover" }}
                      />
                    ) : isDone(j) && j.url && j.isImage ? (
                      <img src={j.url} alt={j.prompt} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                    ) : failed ? (
                      "Failed"
                    ) : isQueued ? (
                      "Queued"
                    ) : j.progress < 100 ? (
                      `${Math.floor(j.progress)}%`
                    ) : (
                      "Ready"
                    )}
                  </div>
                  <div className="t">
                    <label style={{ display: "flex", gap: 6, margin: 0, color: failed ? "#e5484d" : "var(--ink)" }}>
                      <input type="checkbox" style={{ width: "auto" }} disabled={!isDone(j)} checked={j.sel && isDone(j)} onChange={() => setJobs((js) => js.map((x) => x.id === j.id ? { ...x, sel: !x.sel } : x))} />
                      <b>Video {j.n}</b>
                    </label>
                    <div style={{ wordBreak: "break-word" }}>{j.model} · {j.prompt}</div>
                    {j.progress < 100 && !isQueued && <div className="bar"><i style={{ width: j.progress + "%" }} /></div>}
                    {isQueued && <small style={{ color: "var(--mute)" }}>Waiting in 5-video batch queue...</small>}
                    {failed && (
                      <>
                        <div style={{ color: "#e5484d", fontWeight: 600, fontSize: 12.5, whiteSpace: "normal", marginTop: 4 }}>
                          {j.errorMsg ?? "Failed / Policy violation. Edit prompt or retry:"}
                        </div>
                        <input
                          style={{ marginTop: 6, borderColor: "#e5484d" }}
                          value={j.edit ?? j.prompt}
                          onChange={(e) => setJobs((js) => js.map((x) => x.id === j.id ? { ...x, edit: e.target.value } : x))}
                        />
                        <button
                          className="ghost"
                          style={{ marginTop: 6, padding: "4px 12px", color: "#fff", background: "#e5484d", borderColor: "#e5484d" }}
                          onClick={() => regenerate(j)}
                        >
                          ↻ Retry Video {j.n}
                        </button>
                      </>
                    )}
                    {isDone(j) && <button className="ghost" style={{ marginTop: 6, padding: "3px 10px" }} disabled={!nameMode} onClick={() => downloadOne(j)}>Download ({nameFor(j)})</button>}
                  </div>
                </div>
              );
            })}</div>}</>}
        </main></div>
    <a className="wa" href="https://wa.me/923497845690" target="_blank" rel="noopener noreferrer" aria-label="Chat with us on WhatsApp" title="Chat on WhatsApp">
      <svg width="28" height="28" viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2c-1.5 0-3-.4-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.200zm4.5-6.1c-.2-.1-1.500-.7-1.700-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.200-.3.200-.5.100-1.300-.6-2.200-1.200-3-2.700-.2-.4.2-.4.600-1.200.1-.2 0-.3 0-.4l-.8-1.800c-.2-.5-.4-.4-.6-.4h-.5c-.2 0-.4.1-.7.3-.2.300-.9.900-.9 2.200s.9 2.500 1 2.700c.1.200 1.800 2.800 4.400 3.900 1.600.7 2.300.7 3.100.6.500-.1 1.500-.6 1.700-1.200.2-.6.2-1.100.2-1.200-.1-.1-.3-.2-.5-.3z"/></svg>
    </a>
    </div></div>);
}
