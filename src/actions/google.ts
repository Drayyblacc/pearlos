"use server";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { googleFor } from "@/lib/google";
import { logActivity } from "@/lib/log";
import { str } from "@/lib/format";

export async function disconnectGoogle() {
  const user = await requireUser();
  await db.delete(t.googleAccounts).where(eq(t.googleAccounts.userId, user.id));
  await logActivity({ userId: user.id, action: "delete", entity: "email", summary: `${user.name} disconnected Google` });
  revalidatePath("/inbox");
}

export async function sendEmail(fd: FormData) {
  const user = await requireUser("inbox");
  const g = await googleFor(user.id);
  if (!g) throw new Error("Google not connected");
  // line breaks in the address or subject would let extra headers (such as Bcc) be smuggled in
  const oneLine = (v: string | null) => (v ?? "").replace(/[\r\n]+/g, " ").trim();
  const to = oneLine(str(fd.get("to"))), subject = oneLine(str(fd.get("subject"))), body = str(fd.get("body")) ?? "";
  if (!to) throw new Error("Add a recipient.");
  const threadId = str(fd.get("threadId"));
  const encSubject = /^[\x20-\x7e]*$/.test(subject) ? subject : `=?UTF-8?B?${Buffer.from(subject).toString("base64")}?=`;
  const raw = Buffer.from(`To: ${to}\r\nSubject: ${encSubject}\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${body}`).toString("base64url");
  await g.gmail.users.messages.send({ userId: "me", requestBody: { raw, ...(threadId ? { threadId } : {}) } });
  await logActivity({ userId: user.id, action: "create", entity: "email", summary: `${user.name} sent an email to ${to}: "${subject}"`, meta: { to, subject, body } });
  revalidatePath("/inbox");
}

export async function createEvent(fd: FormData) {
  const user = await requireUser("calendar");
  const g = await googleFor(user.id);
  if (!g) throw new Error("Google not connected");
  const date = str(fd.get("date"))!, start = str(fd.get("start")) ?? "09:00", end = str(fd.get("end")) ?? "10:00";
  const summary = str(fd.get("summary")) ?? "Meeting";
  const tz = "Europe/London";
  await g.calendar.events.insert({ calendarId: "primary", requestBody: {
    summary, description: str(fd.get("description")) ?? undefined,
    start: { dateTime: `${date}T${start}:00`, timeZone: tz }, end: { dateTime: `${date}T${end}:00`, timeZone: tz },
  } });
  await logActivity({ userId: user.id, action: "create", entity: "calendar", summary: `${user.name} added "${summary}" on ${date} ${start}` });
  revalidatePath("/calendar");
}
