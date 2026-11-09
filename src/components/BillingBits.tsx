"use client";
import { useActionState } from "react";
import { CreditCard, Copy } from "lucide-react";
import { makePaymentLink } from "@/actions/finance";

export function PaymentLinkButton({ id, url }: { id: string; url: string | null }) {
  const [state, action, pending] = useActionState<{ ok?: string; error?: string } | undefined, FormData>(makePaymentLink, undefined);
  const link = state?.ok ?? url;
  return (
    <div className="stack" style={{ gap: 8 }}>
      {link ? (
        <div className="row wrap" style={{ gap: 6 }}>
          <a href={link} target="_blank" rel="noreferrer" className="pill green" style={{ maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis" }}><CreditCard size={12} /> {link.replace("https://", "")}</a>
          <button className="icon-btn" type="button" title="Copy link" onClick={() => navigator.clipboard.writeText(link)}><Copy /></button>
        </div>
      ) : (
        <form action={action}><input type="hidden" name="id" value={id} /><button className="btn sm" disabled={pending}><CreditCard /> {pending ? "Creating..." : "Create Stripe payment link"}</button></form>
      )}
      {state?.error && <span style={{ color: "var(--amber)", fontSize: 12.5 }}>{state.error}</span>}
    </div>
  );
}
