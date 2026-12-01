"use server";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, t } from "@/db";
import { requireUser } from "@/lib/auth";
import { str, toDate } from "@/lib/format";
import { detectKind } from "@/lib/privacytext";
import { runRoutine } from "@/lib/routines";
import {
  checkAddressNow, createDraftRequest, findPrivacyContact, identityFields, logPrivacy,
  huntForReplies, markRequestSent, pwnedPasswordRange, sendPrivacyRequest,
} from "@/lib/privacy";
import { fingerprint } from "@/lib/privacy";
import { encrypt } from "@/lib/crypto";

// What you are allowed to put on the list, and what each is called when it is written to the activity
// log. The log gets the kind and never the value.
const KINDS: Record<string, string> = {
  email: "email address", phone: "phone number", address: "postal address", name: "name",
  dob: "date of birth", nino: "National Insurance number", passport: "passport number",
  driving_licence: "driving licence number", username: "username",
};

export async function addIdentity(fd: FormData) {
  const user = await requireUser("privacy");
  const chosen = str(fd.get("kind")) ?? "auto";
  const postcode = str(fd.get("postcode"))?.toUpperCase().replace(/\s+/g, "") ?? null;
  // a postcode on its own is a perfectly reasonable thing to add, so it stands in as the detail
  const raw = str(fd.get("value")) ?? (postcode ? postcode : null);
  if (!raw) return "Type the detail itself, or at least a postcode.";
  // the dropdown is a correction, not a chore: by default it works out what you typed
  const kind = chosen === "auto" || !KINDS[chosen] ? detectKind(raw, !!postcode) : chosen;
  if (kind === "email" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(raw)) return "That does not look like an email address.";
  const fields = identityFields(kind, raw);
  await db.insert(t.privacyIdentities).values({
    ownerId: user.id, kind, label: str(fd.get("label")), ...fields,
    postcode,
    validFrom: toDate(fd.get("validFrom")), validTo: toDate(fd.get("validTo")),
    current: !toDate(fd.get("validTo")),
    // only email addresses can be checked against the breach database, so only they default to being watched
    monitor: kind === "email" ? fd.get("monitor") !== "off" : false,
  }).onConflictDoNothing({ target: [t.privacyIdentities.ownerId, t.privacyIdentities.kind, t.privacyIdentities.normalised] });
  await logPrivacy(user, "create", `${user.name} added ${/^[aeiou]/i.test(KINDS[kind]!) ? "an" : "a"} ${KINDS[kind]} to the privacy list`);
  revalidatePath("/privacy");
  return `Added as ${KINDS[kind]}${chosen === "auto" ? ". Change the dropdown if that is wrong." : "."}`;
}

export async function deleteIdentity(fd: FormData) {
  const user = await requireUser("privacy");
  const id = String(fd.get("id"));
  // the owner check is on the row, not the role: nobody deletes anybody else's records
  const [gone] = await db.delete(t.privacyIdentities)
    .where(and(eq(t.privacyIdentities.id, id), eq(t.privacyIdentities.ownerId, user.id)))
    .returning({ kind: t.privacyIdentities.kind });
  if (gone) await logPrivacy(user, "delete", `${user.name} removed ${KINDS[gone.kind] ?? "an entry"} from the privacy list`);
  revalidatePath("/privacy");
}

export async function toggleMonitor(fd: FormData) {
  const user = await requireUser("privacy");
  const id = String(fd.get("id"));
  const on = fd.get("on") === "1";
  await db.update(t.privacyIdentities).set({ monitor: on })
    .where(and(eq(t.privacyIdentities.id, id), eq(t.privacyIdentities.ownerId, user.id)));
  await logPrivacy(user, "update", `${user.name} turned breach checking ${on ? "on" : "off"} for one address`);
  revalidatePath("/privacy");
}

/** Checks one address now. The result shows up as the new last checked time, or as the problem if it failed. */
export async function checkOneNow(fd: FormData) {
  const user = await requireUser("privacy");
  const said = await checkAddressNow(String(fd.get("id")), user.id);
  revalidatePath("/privacy");
  return said;
}

/** Runs the whole background check now, through the routine, so the Routines page records the result too. */
export async function sweepNow() {
  await requireUser("privacy");
  const said = await runRoutine("privacy_breach_sweep", true);
  revalidatePath("/privacy");
  return said;
}

export async function refreshCatalogueNow() {
  await requireUser("privacy");
  const said = await runRoutine("privacy_catalogue", true);
  revalidatePath("/privacy");
  return said;
}

/** Marks a finding as dealt with: password changed, two step sign in switched on, card replaced. */
export async function resolveExposure(fd: FormData) {
  const user = await requireUser("privacy");
  const id = String(fd.get("id"));
  const on = fd.get("on") === "1";
  // the exposure is reached through the identity, so the owner check still applies
  const [row] = await db.select({ owner: t.privacyIdentities.ownerId })
    .from(t.privacyExposures).innerJoin(t.privacyIdentities, eq(t.privacyExposures.identityId, t.privacyIdentities.id))
    .where(eq(t.privacyExposures.id, id));
  if (row?.owner !== user.id) return;
  await db.update(t.privacyExposures).set({ resolved: on, resolvedNote: str(fd.get("note")) })
    .where(eq(t.privacyExposures.id, id));
  await logPrivacy(user, "update", `${user.name} marked a breach finding as ${on ? "dealt with" : "not dealt with"}`);
  revalidatePath("/privacy");
}

/**
 * What you found when you looked at a site yourself. A row saying your details were not there, dated
 * after a removal, is the only honest basis for saying a listing has actually gone.
 */
export async function recordFinding(fd: FormData) {
  const user = await requireUser("privacy");
  const targetId = String(fd.get("targetId"));
  const [target] = await db.select({ name: t.privacyTargets.name }).from(t.privacyTargets).where(eq(t.privacyTargets.id, targetId));
  if (!target) return;
  await db.insert(t.privacyFindings).values({
    ownerId: user.id, targetId, found: fd.get("found") === "1",
    url: str(fd.get("url")), detail: str(fd.get("detail")), howFound: "manual",
  });
  await logPrivacy(user, "create", `${user.name} recorded what they found on ${target.name}`);
  revalidatePath("/privacy");
}

/** Records the privacy contact you looked up, and that it was checked, so nothing is sent to a stale address. */
export async function saveTargetContact(fd: FormData) {
  const user = await requireUser("privacy");
  const id = String(fd.get("id"));
  const email = str(fd.get("contactEmail"));
  const [target] = await db.update(t.privacyTargets)
    .set({ contactEmail: email, method: email ? "email" : "web_form", contactVerifiedAt: email ? new Date() : null })
    .where(eq(t.privacyTargets.id, id)).returning({ name: t.privacyTargets.name });
  if (target) await logPrivacy(user, "update", `${user.name} checked the privacy contact for ${target.name}`);
  revalidatePath("/privacy");
}

const LOOKS_LIKE_EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * Adds a whole list at once: paste every address you have ever used, one per line, and they all go on.
 * Anything that looks like an email address is treated as one whatever the chosen kind is, because a
 * list pasted out of a password manager is usually a mix. Repeats are ignored rather than refused.
 */
export async function addManyIdentities(fd: FormData) {
  const user = await requireUser("privacy");
  const fallback = str(fd.get("kind")) ?? "auto";
  const lines = (str(fd.get("list")) ?? "")
    .split(/[\r\n,;]+/).map((l) => l.trim()).filter(Boolean).slice(0, 500);
  if (!lines.length) return;

  const rows = lines.map((raw) => {
    const kind = fallback === "auto" || !KINDS[fallback] ? detectKind(raw) : LOOKS_LIKE_EMAIL.test(raw) ? "email" : fallback;
    if (kind === "email" && !LOOKS_LIKE_EMAIL.test(raw)) return null;
    return {
      ownerId: user.id, kind, ...identityFields(kind, raw),
      monitor: kind === "email", label: null, postcode: null,
    };
  }).filter((r): r is NonNullable<typeof r> => r !== null);
  if (!rows.length) return;

  // the same address twice in one paste would make the database refuse the whole statement
  const seen = new Set<string>();
  const unique = rows.filter((r) => {
    const key = `${r.kind}:${r.normalised}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  const added = await db.insert(t.privacyIdentities).values(unique)
    .onConflictDoNothing({ target: [t.privacyIdentities.ownerId, t.privacyIdentities.kind, t.privacyIdentities.normalised] })
    .returning({ id: t.privacyIdentities.id });
  await logPrivacy(user, "create", `${user.name} added ${added.length} details to the privacy list in one go`);
  revalidatePath("/privacy");
  return `Added ${added.length} of ${lines.length}${added.length < lines.length ? ", the rest were already on the list" : ""}.`;
}

/**
 * Hands back the block of leaked password fingerprints starting with those five characters.
 * The browser does the rest. Nothing identifying is sent, and nothing at all is stored.
 */
export async function passwordRange(prefix: string) {
  await requireUser("privacy");
  return pwnedPasswordRange(prefix);
}

/** Writes the letter for one organisation and keeps it as a draft. Nothing leaves Pearl OS. */
export async function draftRequest(fd: FormData) {
  const user = await requireUser("privacy");
  const targetId = String(fd.get("targetId"));
  const note = await createDraftRequest(user, targetId);
  await logPrivacy(user, "create", `${user.name} drafted a removal letter`);
  revalidatePath("/privacy");
  return note;
}

/** Your edits to a draft. The letter is yours; this only stores what you have written. */
export async function saveDraft(fd: FormData) {
  const user = await requireUser("privacy");
  const id = String(fd.get("id"));
  const body = str(fd.get("body"));
  const subject = str(fd.get("subject"));
  const [req] = await db.update(t.privacyRequests)
    .set({ draftBody: body, draftSubject: subject })
    .where(and(eq(t.privacyRequests.id, id), eq(t.privacyRequests.ownerId, user.id), eq(t.privacyRequests.status, "draft")))
    .returning({ id: t.privacyRequests.id });
  if (req && body) {
    await db.insert(t.privacyEvents).values({
      requestId: req.id, kind: "edited", direction: "out", actor: user.name,
      subject, bodyEnc: encrypt(body), sha256: fingerprint(body),
    });
  }
  revalidatePath("/privacy");
}

/**
 * You sent it. This is the moment the one month starts, so it is recorded as a fact rather than
 * guessed: whichever way you sent it, the clock and the evidence trail begin here.
 */
export async function markSent(fd: FormData) {
  const user = await requireUser("privacy");
  const how = String(fd.get("how") || "email");
  const note = await markRequestSent(user, String(fd.get("id")), how);
  await logPrivacy(user, "update", `${user.name} sent a removal request and started its one month clock`);
  revalidatePath("/privacy");
  return note;
}

/** Looks on their website for the right address to write to. */
export async function findContact(fd: FormData) {
  const user = await requireUser("privacy");
  const note = await findPrivacyContact(String(fd.get("targetId")));
  await logPrivacy(user, "update", `${user.name} looked up a privacy contact`);
  revalidatePath("/privacy");
  return note;
}

/** Throws a draft away. Only a draft: anything already sent is evidence and stays. */
export async function discardDraft(fd: FormData) {
  const user = await requireUser("privacy");
  await db.delete(t.privacyRequests).where(and(
    eq(t.privacyRequests.id, String(fd.get("id"))),
    eq(t.privacyRequests.ownerId, user.id),
    eq(t.privacyRequests.status, "draft"),
  ));
  await logPrivacy(user, "delete", `${user.name} discarded a draft letter`);
  revalidatePath("/privacy");
}

/**
 * Sends the letter from one of your own mailboxes. The only path in this module that sends anything,
 * and it still only runs because you pressed the button.
 */
export async function sendFromPearl(fd: FormData) {
  const user = await requireUser("privacy");
  const note = await sendPrivacyRequest(user, String(fd.get("id")), String(fd.get("mailAccountId")));
  revalidatePath("/privacy");
  return note;
}

/** Searches a mailbox for replies the inbox watcher never saw: filed away, in spam, or arrived unwatched. */
export async function huntReplies(fd: FormData) {
  const user = await requireUser("privacy");
  const note = await huntForReplies(user, String(fd.get("mailAccountId")));
  revalidatePath("/privacy");
  return note;
}
