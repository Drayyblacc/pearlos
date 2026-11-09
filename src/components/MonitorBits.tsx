"use client";
import { useActionState } from "react";
import { Download } from "lucide-react";
import { import20i } from "@/actions/monitors";

export function Import20i() {
  const [state, action, pending] = useActionState<{ ok?: string; error?: string } | undefined, FormData>(async () => import20i(), undefined);
  return (
    <form action={action} className="row wrap" style={{ gap: 8 }}>
      <button className="btn" disabled={pending}><Download /> {pending ? "Importing..." : "Import my 20i sites"}</button>
      {state?.ok && <span style={{ color: "var(--green)", fontSize: 12.5 }}>{state.ok}</span>}
      {state?.error && <span style={{ color: "var(--amber)", fontSize: 12.5 }}>{state.error}</span>}
    </form>
  );
}
