const COLORS = ["#ff7a45", "#ff4d8d", "#8b7bff", "#48d6e8", "#3ddc97", "#ffbe55", "#c4baff", "#7ad7ff"];

/** Radial "visual cortex": one segment per data source, dots sized by how much is stored. */
export function MemoryGraph({ sources, total }: { sources: { label: string; count: number }[]; total: number }) {
  const S = 560, c = S / 2, rIn = 70, rOut = 235;
  const sum = Math.max(1, sources.reduce((a, s) => a + Math.max(1, s.count), 0));
  let angle = -Math.PI / 2;
  const gap = 0.04;
  return (
    <svg className="memory-graph" viewBox={`0 0 ${S} ${S}`}>
      <circle cx={c} cy={c} r={rOut + 12} fill="none" stroke="rgba(255,255,255,.08)" />
      <circle cx={c} cy={c} r={rIn - 10} fill="none" stroke="rgba(255,255,255,.08)" strokeDasharray="2 4" />
      {sources.map((s, i) => {
        const span = (Math.max(1, s.count) / sum) * Math.PI * 2;
        const a0 = angle + gap / 2, a1 = angle + span - gap / 2;
        angle += span;
        const n = Math.min(260, 20 + s.count * 6);
        const dots = Array.from({ length: n }, (_, k) => {
          const fa = a0 + ((k * 0.618) % 1) * (a1 - a0);
          const fr = rIn + ((k * 0.37 + (k % 7) * 0.11) % 1) * (rOut - rIn);
          return <circle key={k} cx={c + Math.cos(fa) * fr} cy={c + Math.sin(fa) * fr} r={1.4} fill={COLORS[i % COLORS.length]} opacity={0.35 + ((k * 13) % 10) / 16} />;
        });
        const mid = (a0 + a1) / 2;
        const lx = c + Math.cos(mid) * (rOut + 30), ly = c + Math.sin(mid) * (rOut + 30);
        return (
          <g key={s.label}>
            {dots}
            <text x={lx} y={ly} textAnchor={Math.cos(mid) > 0.2 ? "start" : Math.cos(mid) < -0.2 ? "end" : "middle"} dominantBaseline="middle" fill="#ecebf3" fontSize="11" letterSpacing="1.5">
              {s.label.toUpperCase()} <tspan fill="#8a8999">{s.count}</tspan>
            </text>
          </g>
        );
      })}
      <polygon points={Array.from({ length: 6 }, (_, k) => `${c + Math.cos((k * Math.PI) / 3) * 34},${c + Math.sin((k * Math.PI) / 3) * 34}`).join(" ")} fill="#0c0c11" stroke="rgba(255,255,255,.3)" />
      <text x={c} y={c - 4} textAnchor="middle" fill="#ecebf3" fontSize="12">Memory core</text>
      <text x={c} y={c + 12} textAnchor="middle" fill="#8a8999" fontSize="10">{total.toLocaleString()} items</text>
    </svg>
  );
}
