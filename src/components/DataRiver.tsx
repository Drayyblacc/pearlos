"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Cloud, Cpu, Sparkles, Route, Mail, Flame, Search, CreditCard, Send, MessageCircle, Database, Server, AudioLines, CalendarDays, Maximize2, Plug, Gem,
} from "lucide-react";
import type { FlowData } from "@/lib/dataflow";
import { setDefaultProvider } from "@/actions/settings";

/* Logical drawing space. Everything is laid out in these units and scaled to the card width. */
const W = 1000, H = 300;
const SOURCE_COLORS = ["#ff7a45", "#ffbe55", "#8b7bff", "#48d6e8", "#ff4d8d", "#3ddc97", "#c4baff", "#f3e9d2", "#7ad7ff", "#ffa07a", "#b9f18c"];
const CLOUD_STRANDS = ["#ff7a45", "#ffbe55", "#f3e9d2", "#c4baff", "#8b7bff"];
const LOCAL_STRANDS = ["#8b7bff", "#c4baff", "#ffffff", "#a594ff", "#e6e0ff"];
const ICONS: Record<string, typeof Mail> = {
  anthropic: Sparkles, openrouter: Route, gemini: Gem, mail: Mail, firecrawl: Flame, web: Search, stripe: CreditCard, telegram: Send,
  whatsapp: MessageCircle, leads: Database, twentyi: Server, fish: AudioLines, google: CalendarDays,
};
type View = "galaxy" | "river" | "network";

/* ---------- river geometry ---------- */
type Pt = { x: number; y: number };
function cubic(a: Pt, b: Pt, c: Pt, d: Pt, n: number): Pt[] {
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n, u = 1 - t;
    return { x: u * u * u * a.x + 3 * u * u * t * b.x + 3 * u * t * t * c.x + t * t * t * d.x, y: u * u * u * a.y + 3 * u * u * t * b.y + 3 * u * t * t * c.y + t * t * t * d.y };
  });
}
function line(a: Pt, b: Pt, n: number): Pt[] {
  return Array.from({ length: n + 1 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n }));
}
const RIVER_Y = 72;
const RIVER: Pt[] = [
  ...line({ x: 196, y: 150 }, { x: 360, y: 150 }, 30),
  ...cubic({ x: 360, y: 150 }, { x: 445, y: 150 }, { x: 440, y: RIVER_Y }, { x: 525, y: RIVER_Y }, 40).slice(1),
  ...line({ x: 525, y: RIVER_Y }, { x: 935, y: RIVER_Y }, 60).slice(1),
  ...cubic({ x: 935, y: RIVER_Y }, { x: 962, y: RIVER_Y }, { x: 966, y: 86 }, { x: 966, y: 112 }, 16).slice(1),
];
const CUM = RIVER.reduce<number[]>((acc, p, i) => { acc.push(i ? acc[i - 1] + Math.hypot(p.x - RIVER[i - 1].x, p.y - RIVER[i - 1].y) : 0); return acc; }, []);
const LEN = CUM[CUM.length - 1];
function along(s: number) {
  const d = (((s % 1) + 1) % 1) * LEN;
  let i = 1;
  while (i < CUM.length - 1 && CUM[i] < d) i++;
  const a = RIVER[i - 1], b = RIVER[i], f = (d - CUM[i - 1]) / Math.max(1e-6, CUM[i] - CUM[i - 1]);
  const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1;
  return { x: a.x + dx * f, y: a.y + dy * f, nx: -dy / l, ny: dx / l };
}

/* deterministic random so the server and client agree and the picture is stable */
function rng(seed: number) { return () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }; }

export function DataRiver({ data, canSwitch, defaultView = "river", title = "AI models" }: { data: FlowData; canSwitch: boolean; defaultView?: View; title?: string }) {
  const [view, setView] = useState<View>(defaultView);
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const local = data.mode === "local";
  const cloudOn = data.models.filter((m) => m.on);
  const servicesOn = data.services.filter((s) => s.on);
  const shown = (servicesOn.length ? servicesOn : data.services).slice(0, 6);
  const more = (servicesOn.length ? servicesOn.length : data.services.length) - shown.length;
  const sources = useMemo(() => [...data.sources].sort((a, b) => b.count - a.count), [data.sources]);
  const legend = sources.filter((s) => s.count > 0).slice(0, 6);
  const colorOf = useMemo(() => Object.fromEntries(sources.map((s, i) => [s.label, SOURCE_COLORS[i % SOURCE_COLORS.length]])), [sources]);

  // where things sit in the logical space
  const apiX = shown.map((_, i) => 560 + (i * (more > 0 ? 330 : 380)) / Math.max(1, shown.length - (more > 0 ? 0 : 1)));
  const topNodes = local ? [{ id: "local", label: data.localModel.label, on: data.localModel.on }] : (cloudOn.length ? cloudOn : data.models);
  const modelX = topNodes.map((_, i) => 920 - (topNodes.length - 1 - i) * 92);

  useEffect(() => {
    const cv = canvas.current, box = wrap.current;
    if (!cv || !box) return;
    const ctx = cv.getContext("2d")!;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let scale = 1, raf = 0, frame = 0;

    const fit = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = box.clientWidth;
      scale = w / W;
      cv.width = Math.round(w * dpr); cv.height = Math.round(H * scale * dpr);
      cv.style.width = `${w}px`; cv.style.height = `${H * scale}px`;
      ctx.setTransform(dpr * scale, 0, 0, dpr * scale, 0, 0);
    };
    fit();
    const ro = new ResizeObserver(fit); ro.observe(box);

    // galaxy stars, coloured by how much each source holds
    const r = rng(7);
    const weights = sources.map((s) => Math.max(1, s.count));
    const wsum = weights.reduce((a, b) => a + b, 0);
    const pick = () => { let x = r() * wsum; for (let i = 0; i < weights.length; i++) { x -= weights[i]; if (x <= 0) return i; } return 0; };
    const starCount = view === "galaxy" ? 2200 : 1300;
    const stars = Array.from({ length: starCount }, () => {
      // mostly a round cloud packed towards the core, with faint spiral arms through it
      const spiral = r() < 0.3, rad = spiral ? Math.pow(r(), 0.9) : Math.pow(r(), 1.9), arm = Math.floor(r() * 3);
      const a = spiral ? arm * ((Math.PI * 2) / 3) + rad * 3.6 + (r() - 0.5) * 0.7 : r() * Math.PI * 2;
      return { rad, a, size: 0.4 + r() * 1.3 * (1 - rad * 0.5), tw: r() * Math.PI * 2, c: SOURCE_COLORS[pick() % SOURCE_COLORS.length] };
    });
    const strands = local ? LOCAL_STRANDS : CLOUD_STRANDS;
    const flow = Array.from({ length: 3200 }, () => ({ s: r(), k: Math.floor(r() * strands.length), off: (r() - 0.5) * 2.4, v: 0.0006 + r() * 0.0007, size: 0.5 + r() * 1.4, tw: r() * 6, spark: r() < 0.06 }));
    const drops = Array.from({ length: 140 }, () => ({ i: Math.floor(r() * Math.max(1, apiX.length)), t: r(), v: 0.004 + r() * 0.006 }));
    const ups = Array.from({ length: 40 }, () => ({ i: Math.floor(r() * Math.max(1, modelX.length)), t: r(), v: 0.006 + r() * 0.008 }));

    const galaxy = (cx: number, cy: number, R: number, rot: number) => {
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.5);
      g.addColorStop(0, "rgba(255,255,255,.9)"); g.addColorStop(0.18, "rgba(220,212,255,.35)"); g.addColorStop(0.55, "rgba(140,123,255,.08)"); g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R * 0.5, 0, Math.PI * 2); ctx.fill();
      ctx.setLineDash([2, 5]); ctx.strokeStyle = "rgba(255,255,255,.12)"; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(cx, cy, R + 10, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
      for (const p of stars) {
        const a = p.a + rot * (1.4 - p.rad);
        const x = cx + Math.cos(a) * p.rad * R, y = cy + Math.sin(a) * p.rad * R;
        ctx.globalAlpha = 0.35 + 0.65 * Math.abs(Math.sin(p.tw + frame * 0.03));
        ctx.fillStyle = p.rad < 0.18 ? "#ffffff" : p.c;
        ctx.fillRect(x, y, p.size, p.size);
      }
      ctx.globalAlpha = 1;
    };

    const river = () => {
      // faint guide lines for branches
      ctx.strokeStyle = local ? "rgba(165,148,255,.22)" : "rgba(255,190,85,.18)"; ctx.lineWidth = 1;
      apiX.forEach((x) => { ctx.beginPath(); ctx.moveTo(x, RIVER_Y + 10); ctx.lineTo(x, 198); ctx.stroke(); });
      modelX.forEach((x) => { ctx.beginPath(); ctx.moveTo(x, RIVER_Y - 10); ctx.lineTo(x, 46); ctx.stroke(); });
      // soft ribbon under each strand, then the glitter on top
      strands.forEach((col, k) => {
        const off = (k - (strands.length - 1) / 2) * 3.4;
        ctx.strokeStyle = col; ctx.globalAlpha = 0.16; ctx.lineWidth = 3.2; ctx.lineCap = "round";
        ctx.beginPath();
        for (let i = 12; i <= 120; i++) { const q = along(i / 120 * 0.999); const x = q.x + q.nx * off, y = q.y + q.ny * off; if (i > 12) ctx.lineTo(x, y); else ctx.moveTo(x, y); }
        ctx.stroke();
      });
      for (const p of flow) {
        if (!reduce) p.s = (p.s + p.v) % 1;
        const q = along(p.s);
        const spread = 1 + Math.max(0, 0.14 - p.s) * 40;
        const off = ((p.k - (strands.length - 1) / 2) * 3.4 + p.off) * spread;
        const fade = Math.min(1, p.s * 7); // thread out of the galaxy rather than start as a block
        ctx.globalAlpha = fade * (p.spark ? 0.6 + 0.4 * Math.abs(Math.sin(p.tw + frame * 0.12)) : 0.35 + 0.5 * Math.abs(Math.sin(p.tw + frame * 0.05)));
        ctx.fillStyle = p.spark ? "#ffffff" : strands[p.k];
        const sz = p.spark ? p.size + 0.6 : p.size;
        ctx.fillRect(q.x + q.nx * off, q.y + q.ny * off, sz, sz);
      }
      ctx.fillStyle = local ? "#c4baff" : "#ffbe55";
      for (const d of drops) {
        if (!apiX.length) break;
        if (!reduce) d.t = (d.t + d.v) % 1;
        ctx.globalAlpha = 0.8 * (1 - d.t);
        ctx.fillRect(apiX[d.i % apiX.length] - 0.8, RIVER_Y + 10 + d.t * 128, 1.6, 1.6);
      }
      ctx.fillStyle = local ? "#ffffff" : "#ff7a45";
      for (const u of ups) {
        if (!modelX.length) break;
        if (!reduce) u.t = (u.t + u.v) % 1;
        ctx.globalAlpha = 0.9 * (1 - u.t);
        ctx.fillRect(modelX[u.i % modelX.length] - 0.8, RIVER_Y - 10 - u.t * 24, 1.6, 1.6);
      }
      ctx.globalAlpha = 1;
    };

    const network = () => {
      const cx = 500, cy = 150, n = sources.length;
      sources.forEach((s, i) => {
        const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
        const x = cx + Math.cos(a) * 360, y = cy + Math.sin(a) * 112;
        ctx.strokeStyle = "rgba(255,255,255,.10)"; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(x, y); ctx.stroke();
        const k = ((frame * 0.006 + i * 0.13) % 1);
        ctx.fillStyle = colorOf[s.label];
        for (let j = 0; j < 3; j++) { const f = (k + j / 3) % 1; ctx.globalAlpha = 0.9 * (1 - f); ctx.fillRect(x + (cx - x) * f - 1, y + (cy - y) * f - 1, 2, 2); }
        ctx.globalAlpha = 1;
        const rad = 3 + Math.min(14, Math.sqrt(s.count) * 1.6);
        const g = ctx.createRadialGradient(x, y, 0, x, y, rad * 2.2);
        g.addColorStop(0, colorOf[s.label]); g.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, rad * 2.2, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#ecebf3"; ctx.font = "500 11px Inter, system-ui, sans-serif"; ctx.textAlign = Math.cos(a) > 0.2 ? "left" : Math.cos(a) < -0.2 ? "right" : "center";
        const lx = x + (Math.cos(a) > 0.2 ? rad + 8 : Math.cos(a) < -0.2 ? -rad - 8 : 0), ly = y + (Math.abs(Math.cos(a)) <= 0.2 ? (Math.sin(a) < 0 ? -rad - 8 : rad + 14) : 4);
        ctx.fillText(`${s.label[0].toUpperCase()}${s.label.slice(1)}  ${s.count.toLocaleString()}`, lx, ly);
      });
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, 46);
      g.addColorStop(0, "rgba(255,255,255,.75)"); g.addColorStop(0.4, "rgba(170,160,255,.3)"); g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, 46, 0, Math.PI * 2); ctx.fill();
    };

    const draw = () => {
      ctx.clearRect(0, 0, W, H);
      ctx.globalCompositeOperation = "lighter";
      const rot = reduce ? 0 : frame * 0.0012;
      if (view === "river") { galaxy(170, 150, 108, rot); river(); }
      else if (view === "galaxy") galaxy(500, 150, 140, rot);
      else network();
      ctx.globalCompositeOperation = "source-over";
      frame++;
      if (!reduce) raf = requestAnimationFrame(draw);
    };
    draw();
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [view, local, sources, colorOf, apiX.length, modelX.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const pct = (x: number) => `${(x / W) * 100}%`, pctY = (y: number) => `${(y / H) * 100}%`;
  const cloudTarget = cloudOn[0]?.id ?? "anthropic";

  return (
    <div className={`card dr ${local ? "dr-local" : ""}`}>
      <div className="dr-side">
        <div className="row between">
          <span className="eyebrow"><span className="dr-dot" /> {title}</span>
          <span className="faint" style={{ fontSize: 11 }}><Maximize2 size={11} /> {data.total.toLocaleString()} items</span>
        </div>
        <div className="dr-ctl">
          <span className="faint">Models</span>
          <div className="seg">
            {canSwitch ? (
              <>
                <form action={setDefaultProvider} style={{ display: "contents" }}><input type="hidden" name="provider" value={cloudTarget} /><button className={local ? "" : "on"}><Cloud size={12} /> Cloud</button></form>
                <form action={setDefaultProvider} style={{ display: "contents" }}><input type="hidden" name="provider" value="ollama" /><button className={local ? "on" : ""}><Cpu size={12} /> Local</button></form>
              </>
            ) : (
              <><button className={local ? "" : "on"} disabled><Cloud size={12} /> Cloud</button><button className={local ? "on" : ""} disabled><Cpu size={12} /> Local</button></>
            )}
          </div>
        </div>
        <div className="dr-ctl">
          <span className="faint">Connectors</span>
          <span className={`pill ${servicesOn.length ? "green" : ""}`}><Plug size={11} /> {servicesOn.length ? `${servicesOn.length} on` : "none yet"}</span>
        </div>
        <p className="faint dr-note">
          {local
            ? <>{data.localModel.label} answers on this machine. Connected services only get what a task needs.</>
            : <>Your data stays here. Requests can go to {cloudOn.length} cloud {cloudOn.length === 1 ? "model" : "models"} and {servicesOn.length} connected {servicesOn.length === 1 ? "service" : "services"}.</>}
        </p>
        <div className="dr-legend">
          {legend.map((s) => <span key={s.label}><i style={{ background: colorOf[s.label] }} />{s.label} <b>{s.count.toLocaleString()}</b></span>)}
        </div>
        <div className="seg dr-views">
          {(["galaxy", "river", "network"] as View[]).map((v) => <button key={v} type="button" className={view === v ? "on" : ""} onClick={() => setView(v)}>{v[0].toUpperCase() + v.slice(1)}</button>)}
        </div>
      </div>

      <div className="dr-stage" ref={wrap}>
        <canvas ref={canvas} aria-label="Your data and where it flows" role="img" />
        {view !== "network" && (
          <div className="dr-core" style={{ left: pct(view === "river" ? 170 : 500), top: pctY(150) }}>Your data <b>{data.total.toLocaleString()}</b></div>
        )}
        {view === "river" && (
          <>
            <span className="dr-axis" style={{ left: pct(modelX[0] - 70), top: pctY(28) }}>{local ? "LOCAL MODEL" : "MODELS"}</span>
            {topNodes.map((m, i) => {
              const Icon = m.id === "local" ? Cpu : ICONS[m.id] ?? Sparkles;
              return (
                <div key={m.id} className={`dr-node top ${m.on ? "" : "off"}`} style={{ left: pct(modelX[i]), top: pctY(28) }}>
                  <span className="dr-ico"><Icon size={14} /></span><span className="dr-lbl">{m.label}</span>
                </div>
              );
            })}
            <span className="dr-axis" style={{ left: pct(apiX[0] - 80), top: pctY(222) }}>API CALLS</span>
            {shown.map((s, i) => {
              const Icon = ICONS[s.id] ?? Plug;
              return (
                <div key={s.id} className={`dr-node ${s.on ? "" : "off"}`} style={{ left: pct(apiX[i]), top: pctY(222) }}>
                  <span className="dr-ico"><Icon size={14} /></span><span className="dr-lbl">{s.label}</span>
                </div>
              );
            })}
            {more > 0 && <div className="dr-node" style={{ left: pct(966), top: pctY(222) }}><span className="dr-ico dr-more">+{more}</span><span className="dr-lbl">more</span></div>}
          </>
        )}
      </div>
    </div>
  );
}
