import type { LucideIcon } from "lucide-react";

export function Gauge({ value, max = 100, label, sub, icon: Icon, colors = ["#ff7a45", "#ff4d8d"] }: {
  value: number; max?: number; label: string; sub: string; icon: LucideIcon; colors?: [string, string];
}) {
  const pct = Math.max(0, Math.min(1, max ? value / max : 0));
  const r = 50, c = 2 * Math.PI * r;
  const id = `g${label.replace(/\W/g, "")}`;
  return (
    <div className="gauge-card">
      <div className="gauge-orb">
        <svg className="ring" viewBox="0 0 108 108" width="108" height="108">
          <defs><linearGradient id={id}><stop offset="0" stopColor={colors[0]} /><stop offset="1" stopColor={colors[1]} /></linearGradient></defs>
          <circle cx="54" cy="54" r={r} fill="none" stroke="rgba(255,255,255,.06)" strokeWidth="3" />
          <circle cx="54" cy="54" r={r} fill="none" stroke={`url(#${id})`} strokeWidth="3" strokeLinecap="round" strokeDasharray={`${c * pct} ${c}`} />
        </svg>
        <div className="chip" style={{ background: `linear-gradient(135deg, ${colors[0]}, ${colors[1]})` }}><Icon /></div>
      </div>
      <div>
        <div className="big">{label}</div>
        <div className="stat-label">{sub}</div>
      </div>
    </div>
  );
}

export function Ring({ pct, size = 120, label }: { pct: number; size?: number; label: string }) {
  const r = size / 2 - 8, c = 2 * Math.PI * r, p = Math.max(0, Math.min(1, pct));
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      <defs><linearGradient id="ringg"><stop offset="0" stopColor="#8b7bff" /><stop offset="1" stopColor="#ff4d8d" /></linearGradient></defs>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,.07)" strokeWidth="8" />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="url(#ringg)" strokeWidth="8" strokeLinecap="round"
        strokeDasharray={`${c * p} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      <text x="50%" y="50%" textAnchor="middle" dominantBaseline="central" fill="#ecebf3" fontSize="22" fontWeight="300">{label}</text>
    </svg>
  );
}

export function Bars({ data, highlightLast = true }: { data: { label: string; value: number }[]; highlightLast?: boolean }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <div>
      <div className="bar-chart">
        {data.map((d, i) => (
          <div key={d.label + i} className={`bar ${highlightLast && i === data.length - 1 ? "hi" : ""}`} style={{ height: `${(d.value / max) * 100}%` }} title={`${d.label}: ${d.value.toFixed(2)}`} />
        ))}
      </div>
      <div className="bar-labels">{data.map((d, i) => <span key={d.label + i}>{d.label}</span>)}</div>
    </div>
  );
}

/** Data flowing from "your data" out to the AI providers in use. */
export function FlowGraphic({ targets, local }: { targets: { label: string; active: boolean }[]; local: boolean }) {
  const W = 760, H = 220, sx = 150, sy = 110;
  const step = (H - 50) / Math.max(1, targets.length - 1);
  const dots = Array.from({ length: 140 }, (_, i) => {
    const a = (i * 137.5 * Math.PI) / 180, rr = 6 + Math.sqrt(i) * 6.2;
    return { x: sx + Math.cos(a) * rr, y: sy + Math.sin(a) * rr, o: 0.25 + ((i * 7) % 10) / 14 };
  });
  const palette = ["#ff7a45", "#ff4d8d", "#8b7bff", "#48d6e8", "#3ddc97", "#ffbe55"];
  return (
    <svg className="flow" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet">
      {dots.map((d, i) => <circle key={i} cx={d.x} cy={d.y} r="1.3" fill="#cfd2ff" opacity={d.o} />)}
      <circle cx={sx} cy={sy} r="80" fill="none" stroke="rgba(255,255,255,.08)" strokeDasharray="2 4" />
      <text x={sx} y={sy + 4} textAnchor="middle" fill="#ecebf3" fontSize="11">Your data</text>
      {targets.map((tg, i) => {
        const ty = 25 + i * step, tx = W - 120;
        const path = `M ${sx + 60} ${sy} C ${sx + 260} ${sy}, ${tx - 220} ${ty}, ${tx} ${ty}`;
        return (
          <g key={tg.label} opacity={tg.active ? 1 : 0.25}>
            {[0, 1, 2, 3].map((k) => (
              <path key={k} d={path} className="stream" stroke={palette[(i + k) % palette.length]} transform={`translate(0 ${k * 2.2 - 3})`} style={{ animationDelay: `${k * -0.7}s`, opacity: 0.75 }} />
            ))}
            <circle cx={tx + 8} cy={ty} r="5" fill={tg.active ? "#3ddc97" : "#5c5b6b"} />
            <text x={tx + 20} y={ty + 4} fill="#ecebf3" fontSize="12">{tg.label}</text>
          </g>
        );
      })}
      <text x={sx} y={H - 6} textAnchor="middle" fill="#8a8999" fontSize="10">{local ? "Private mode: data stays on your server" : "Requests go to enabled providers only"}</text>
    </svg>
  );
}
