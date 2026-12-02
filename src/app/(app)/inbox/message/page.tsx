import { redirect } from "next/navigation";

/** Older links to a single message open it in the reading pane of the inbox. */
export default async function Message({ searchParams }: { searchParams: Promise<{ acc?: string; folder?: string; uid?: string }> }) {
  const sp = await searchParams;
  redirect(`/inbox?src=${sp.acc ?? ""}&folder=${encodeURIComponent(sp.folder ?? "INBOX")}&uid=${sp.uid ?? ""}`);
}
