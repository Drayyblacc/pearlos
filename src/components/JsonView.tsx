import { Fragment } from "react";

/**
 * Shows whatever 20i sends back in a readable way: lists become tables, settings become label and value rows.
 * It makes no assumption about the exact layout, so a part of the API that changes still displays.
 */
const words = (k: string) => { const s = k.replace(/_/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/\s+/g, " ").trim().toLowerCase(); return s.charAt(0).toUpperCase() + s.slice(1); };
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const empty = (v: unknown) => v == null || v === "" || (Array.isArray(v) && v.length === 0) || (isObj(v) && Object.keys(v).length === 0);
const bytes = (n: number) => { const u = ["B", "KB", "MB", "GB", "TB"]; let i = 0; while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; } return `${n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1)} ${u[i]}`; };
const ISO = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})?)?$/;

function Leaf({ k, v }: { k?: string; v: unknown }) {
  if (v == null || v === "") return <span className="faint">none</span>;
  if (typeof v === "boolean") return <span className={`pill ${v ? "green" : ""}`}>{v ? "yes" : "no"}</span>;
  if (typeof v === "number") {
    if (k && /bytes/i.test(k)) return <>{bytes(v)}</>;
    if (k && /(^|_)(time|date|created|updated|expir|modified|at)$|timestamp/i.test(k.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase()) && v > 1e9 && v < 1e11) return <>{new Date(v * 1000).toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short" })}</>;
    return <>{Number.isInteger(v) && k && /id$/i.test(k) ? String(v) : v.toLocaleString("en-GB", { maximumFractionDigits: 2 })}</>;
  }
  const s = String(v);
  if (s === "hidden") return <span className="faint">hidden</span>;
  if (ISO.test(s)) { const d = new Date(s); if (!isNaN(d.getTime())) return <>{d.toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "medium", ...(s.length > 10 ? { timeStyle: "short" } : {}) })}</>; }
  return <span style={{ wordBreak: "break-word" }}>{s.length > 600 ? `${s.slice(0, 600)}…` : s}</span>;
}

const brief = (v: unknown): string => {
  if (v == null || v === "") return "";
  if (Array.isArray(v)) return v.every((x) => !isObj(x) && !Array.isArray(x)) ? v.slice(0, 8).join(", ") + (v.length > 8 ? ` and ${v.length - 8} more` : "") : `${v.length} items`;
  if (isObj(v)) return Object.entries(v).filter(([, x]) => !isObj(x) && !Array.isArray(x) && x !== "" && x != null).slice(0, 4).map(([k, x]) => `${words(k).toLowerCase()}: ${x}`).join(", ") || `${Object.keys(v).length} fields`;
  return String(v);
};

function Table({ rows, first }: { rows: Record<string, unknown>[]; first?: string[] }) {
  const count: Record<string, number> = {};
  for (const r of rows.slice(0, 60)) for (const [k, v] of Object.entries(r)) if (!empty(v)) count[k] = (count[k] ?? 0) + (isObj(v) || Array.isArray(v) ? 0.5 : 1);
  const cols = Object.keys(count).sort((a, b) => count[b] - count[a]).slice(0, 7);
  // keep 20i's own column order among the chosen ones
  const order = Object.keys(rows[0] ?? {}); cols.sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
  const shown = rows.slice(0, 150);
  return (
    <div style={{ overflowX: "auto" }}>
      <table className="table">
        <thead><tr>{first && <th>{first[0]}</th>}{cols.map((c) => <th key={c}>{words(c)}</th>)}</tr></thead>
        <tbody>
          {shown.map((r, i) => (
            <tr key={i}>{first && <td><b>{first[i + 1]}</b></td>}{cols.map((c) => <td key={c} style={{ maxWidth: 320 }}>{isObj(r[c]) || Array.isArray(r[c]) ? <span className="faint" style={{ fontSize: 12 }}>{brief(r[c]).slice(0, 140)}</span> : <Leaf k={c} v={r[c]} />}</td>)}</tr>
          ))}
        </tbody>
      </table>
      {rows.length > shown.length && <div className="faint" style={{ fontSize: 12, padding: "6px 10px" }}>and {rows.length - shown.length} more</div>}
    </div>
  );
}

export function JsonView({ data, depth = 0 }: { data: unknown; depth?: number }) {
  if (empty(data)) return <span className="faint">Nothing here.</span>;
  if (Array.isArray(data)) {
    if (data.every(isObj)) return <Table rows={data as Record<string, unknown>[]} />;
    if (data.every((x) => !isObj(x) && !Array.isArray(x))) return <div className="row wrap" style={{ gap: 6 }}>{data.slice(0, 120).map((x, i) => <span key={i} className="pill">{String(x)}</span>)}{data.length > 120 && <span className="faint">and {data.length - 120} more</span>}</div>;
    return <div className="stack">{data.slice(0, 40).map((x, i) => <JsonView key={i} data={x} depth={depth + 1} />)}</div>;
  }
  if (isObj(data)) {
    const entries = Object.entries(data);
    // a list keyed by name or number, each entry a record: show it as a table
    const shared = entries.length >= 2 && entries.every(([, v]) => isObj(v)) ? Object.keys(entries[0][1] as object).filter((k) => entries.filter(([, v]) => k in (v as object)).length >= entries.length / 2).length : 0;
    if (shared > 0) return <Table rows={entries.map(([, v]) => v as Record<string, unknown>)} first={["Name", ...entries.map(([k]) => k)]} />;
    const simple = entries.filter(([, v]) => !isObj(v) && !(Array.isArray(v) && v.some((x) => isObj(x) || Array.isArray(x))));
    const nested = entries.filter((e) => !simple.includes(e));
    return (
      <div className="stack" style={{ gap: 12 }}>
        {simple.length > 0 && (
          <dl className="kv" style={{ gridTemplateColumns: "minmax(140px, 220px) 1fr" }}>
            {simple.map(([k, v]) => <Fragment key={k}><dt>{words(k)}</dt><dd>{Array.isArray(v) ? (v.length ? <JsonView data={v} depth={depth + 1} /> : <span className="faint">none</span>) : <Leaf k={k} v={v} />}</dd></Fragment>)}
          </dl>
        )}
        {nested.map(([k, v]) => depth >= 3 ? <div key={k} className="faint" style={{ fontSize: 12 }}>{words(k)}: {brief(v)}</div> : (
          <div key={k}><div className="stat-label" style={{ marginBottom: 6, textTransform: "uppercase", letterSpacing: ".06em", fontSize: 11 }}>{words(k)}</div><JsonView data={v} depth={depth + 1} /></div>
        ))}
      </div>
    );
  }
  return <Leaf v={data} />;
}

export function Raw({ data }: { data: unknown }) {
  if (empty(data)) return null;
  return (
    <details style={{ marginTop: 12 }}><summary className="faint" style={{ fontSize: 12, cursor: "pointer" }}>Exactly as 20i sent it</summary>
      <pre className="mono" style={{ fontSize: 11.5, whiteSpace: "pre-wrap", wordBreak: "break-word", maxHeight: 360, overflow: "auto", margin: "8px 0 0", padding: 10, borderRadius: 8, background: "rgba(0,0,0,.3)" }}>{JSON.stringify(data, null, 2).slice(0, 20000)}</pre>
    </details>
  );
}

/** One part of what 20i returned. view is a purpose built display; without one the plain view is used. */
export function PartCard({ title, note, part, view, children }: { title: string; note?: string; part: { ok: boolean; data: unknown; error: string; missing: boolean; path: string }; view?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="card">
      <div className="card-head"><span className="h2">{title}</span>{note && <span className="faint" style={{ fontSize: 12 }}>{note}</span>}</div>
      {children}
      {part.ok ? (view ?? <JsonView data={part.data} />) : part.missing ? <div className="faint">20i does not provide this for this package.</div> : <div className="flash" style={{ margin: 0 }}>Could not read this from 20i: {part.error}</div>}
      {part.ok && <Raw data={part.data} />}
    </div>
  );
}
