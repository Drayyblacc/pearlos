const TONE: Record<string, string> = {
  active: "green", lead: "cyan", past: "", planning: "cyan", on_hold: "amber", done: "green",
  todo: "", doing: "violet", draft: "", sent: "cyan", part_paid: "amber", paid: "green", overdue: "red", void: "",
  high: "red", normal: "", low: "", OWNER: "violet", ADMIN: "cyan", MEMBER: "",
};
export function Status({ value }: { value: string }) {
  return <span className={`pill ${TONE[value] ?? ""}`}><span className="dot" />{value.replace("_", " ").toLowerCase()}</span>;
}

export function PageHead({ eyebrow, title, sub, children }: { eyebrow?: string; title: string; sub?: string; children?: React.ReactNode }) {
  return (
    <div className="page-head">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1 className="h1">{title}</h1>
        {sub && <p className="sub">{sub}</p>}
      </div>
      <div className="row wrap">{children}</div>
    </div>
  );
}

export function Field({ label, children, full }: { label: string; children: React.ReactNode; full?: boolean }) {
  return <div className={`field ${full ? "full" : ""}`}><label>{label}</label>{children}</div>;
}

export const dInput = (d: Date | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : "");
