"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { approveCollection, askCollection, endDirectDebit, inviteClient, runDirectDebit, skipCollection } from "@/lib/directdebit";

export type DdState = { ok?: string; error?: string } | undefined;

/** Makes the set up link for a client and drafts the email. The email waits in Approvals like every other. */
export async function ddInvite(_: DdState, fd: FormData): Promise<DdState> {
  const user = await requireUser("finance");
  const clientId = String(fd.get("clientId"));
  try { await inviteClient(clientId, user); } catch (e) { return { error: (e as Error).message }; }
  revalidatePath(`/clients/${clientId}`); revalidatePath("/queue");
  return { ok: "The link is made and the email to the client is waiting in Approvals. Nothing has been sent yet." };
}

export async function ddEnd(_: DdState, fd: FormData): Promise<DdState> {
  const user = await requireUser("finance");
  if (user.role !== "OWNER") return { error: "Only the owner can end a Direct Debit." };
  if (fd.get("confirm") !== "on") return { error: "Tick the box first. Ending a Direct Debit cannot be undone: the client would have to set it up again." };
  const clientId = String(fd.get("clientId"));
  try { await endDirectDebit(clientId, user); } catch (e) { return { error: (e as Error).message }; }
  revalidatePath(`/clients/${clientId}`);
  return { ok: "The Direct Debit has been ended." };
}

/** Anyone in Finance can ask for an invoice to be collected. Only the owner's approval sends it to the bank. */
export async function ddAsk(_: DdState, fd: FormData): Promise<DdState> {
  const user = await requireUser("finance");
  const invoiceId = String(fd.get("invoiceId"));
  try {
    const row = await askCollection(invoiceId, user);
    if (user.role === "OWNER" && fd.get("now") === "on") { await approveCollection(row.id, user); revalidatePath(`/finance/invoices/${invoiceId}`); return { ok: "Sent to the bank. Direct Debit usually takes about three working days, and the payment is recorded here when it arrives." }; }
  } catch (e) { revalidatePath(`/finance/invoices/${invoiceId}`); return { error: (e as Error).message }; }
  revalidatePath(`/finance/invoices/${invoiceId}`); revalidatePath("/queue");
  return { ok: "Waiting for the owner's approval in Approvals." };
}

export async function ddDecide(_: DdState, fd: FormData): Promise<DdState> {
  const user = await requireUser("queue");
  if (user.role !== "OWNER") return { error: "Only the owner can approve a collection." };
  const id = String(fd.get("id")), what = String(fd.get("do"));
  try {
    if (what === "approve") await approveCollection(id, user);
    else if (what === "skip") await skipCollection(id, user);
    else return { error: "That is not something that can be done here." };
  } catch (e) { revalidatePath("/queue"); return { error: (e as Error).message }; }
  revalidatePath("/queue");
  return { ok: what === "approve" ? "Sent to the bank. It usually takes about three working days." : "Skipped. The invoice is still owed and can be collected from its own page." };
}

/** Asks Stripe now, instead of waiting for the routine. */
export async function ddCheckNow(_: DdState, fd: FormData): Promise<DdState> {
  await requireUser("finance");
  try { const said = await runDirectDebit(); revalidatePath("/queue"); if (fd.get("clientId")) revalidatePath(`/clients/${String(fd.get("clientId"))}`); return { ok: said }; }
  catch (e) { return { error: (e as Error).message }; }
}
