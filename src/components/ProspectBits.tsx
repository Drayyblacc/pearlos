"use client";
import { useActionState } from "react";
import { Search } from "lucide-react";
import { prospectNow, type SState } from "@/actions/sales";

export function FindNow({ queries }: { queries: string[] }) {
  const [state, action, pending] = useActionState<SState, FormData>(prospectNow, undefined);
  return (
    <form action={action} className="stack" style={{ gap: 8 }}>
      <div className="row wrap">
        <select className="select" name="query" style={{ flex: "1 1 260px" }}>
          <option value="">Next searches in rotation</option>
          {queries.map((q) => <option key={q} value={q}>{q}</option>)}
        </select>
        <button className="btn primary" disabled={pending}><Search /> {pending ? "Searching and reading websites..." : "Find prospects now"}</button>
      </div>
      {pending && <span className="faint" style={{ fontSize: 12 }}>This reads each website and can take a minute or two.</span>}
      {state?.ok && <div className="flash ok" style={{ margin: 0 }}>{state.ok}</div>}
      {state?.error && <div className="flash" style={{ margin: 0 }}>{state.error}</div>}
    </form>
  );
}
