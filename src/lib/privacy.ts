import "server-only";
import { createHash } from "crypto";
import { and, asc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { db, t } from "@/db";
import { decrypt, encrypt } from "./crypto";
import { logActivity } from "./log";
import { notify } from "./notify";
import { safeFetch } from "./netguard";
import { mailAccountFor, sendMail, type NewMail } from "./mail";
import { getSecret } from "./secrets";
import { PRIVACY_TARGETS } from "./privacyseed";
import {
  breachKeyOf, dedupeExposures, dueDatesFor, maskOf, normaliseIdentity, parseBreachAnalytics, parseCheckEmail,
  draftLetter, parseHibpAccount, parseHibpCatalogue, parseLeakCheck, parseXonCatalogue, pickPrivacyContact,
  londonDate, readReplyIntent, requestTag, SECRET_KINDS, severityFor, statusForIntent, ukPostcode,
  type LetterDetails, type ReadCatalogue, type ReadExposure,
} from "./privacytext";
import type { PrivacyIdentity, User } from "@/db/schema";

/* ---------------- who can see what ---------------- */

/**
 * Only ever your own records.
 *
 * This is the whole point of the module and it is enforced here, on the row, rather than by rank.
 * Pearl OS can have more than one owner, roles can be changed later in Team, and an owner can see
 * every other module, so "owner only" on its own would not be enough. Nobody reads anybody else's
 * breach findings, address history or identity numbers, whatever their role is.
 */
export const mine = (userId: string) => eq(t.privacyIdentities.ownerId, userId);
export const myRequests = (userId: string) => eq(t.privacyRequests.ownerId, userId);

/**
 * This module's line in the activity log. Counts and plain verbs only.
 *
 * Note what is missing: there is no way to pass a meta object, on purpose. The activity log keeps
 * everything for ever and shows meta as readable detail on the Activity page, and this module holds
 * one person's exposures. So what is recorded is that something happened and how much of it, never
 * what it was. Never put an email address, a postcode, an identity number, a breach name or a word of
 * a letter in here. The organisation written to is fine: that is a business, not your private life.
 */
export async function logPrivacy(user: { id: string }, action: string, summary: string) {
  await logActivity({ userId: user.id, action, entity: "privacy", summary });
}

/** Identity numbers are kept encrypted and only unlocked at the moment a letter is written. */
export function identityValue(row: Pick<PrivacyIdentity, "value" | "secretEnc">) {
  // Deliberately not wrapped in a try. getSecret() swallows a failure to decrypt, which is right for an
  // API key that may simply not be set yet, and would be dangerous here: a record we cannot read must
  // never quietly look like a record with nothing in it.
  if (row.secretEnc) return decrypt(row.secretEnc);
  return row.value ?? "";
}

/** How a typed value is split up for storage: searchable things in the open, identity numbers locked away. */
export function identityFields(kind: string, raw: string) {
  const value = raw.trim();
  const normalised = normaliseIdentity(kind, value);
  if (SECRET_KINDS.includes(kind)) return { value: null, secretEnc: encrypt(value), mask: maskOf(value), normalised };
  return { value, secretEnc: null, mask: null, normalised };
}

/* ---------------- the checklist ---------------- */

/** Puts the starting checklist in place. Safe to call on every page load: existing rows are left alone. */
export async function ensurePrivacyTargets() {
  await db.insert(t.privacyTargets).values(PRIVACY_TARGETS.map((s) => ({
    slug: s.slug, name: s.name, website: s.website ?? null, jurisdiction: s.jurisdiction,
    category: s.category, method: s.method, formUrl: s.formUrl ?? null, contactEmail: s.contactEmail ?? null,
    legalBasis: s.legalBasis, rootCause: s.rootCause ?? false, requiresId: s.requiresId ?? false,
    responseDays: s.responseDays ?? 30, recheckDays: s.recheckDays ?? 180, priority: s.priority,
    regulator: s.regulator ?? "ICO", notes: s.notes ?? null, source: "seed",
  }))).onConflictDoNothing({ target: t.privacyTargets.slug });
}

/* ---------------- breach checking, kept inside the free allowance ---------------- */

// The free breach database allows one internet address two checks a second, twenty five an hour and a
// hundred a day, shared between the quick check and the fuller one. These are set well under that, so
// pressing "Check now" by hand can never use up what the background check needs. A dirty address costs
// two calls, which is why the per run figure counts calls rather than addresses.
const XON_PER_RUN = 3;
const XON_PER_HOUR = 15;
const XON_PER_DAY = 60;
const XON_GAP_MS = 1500;
const LC_PER_HOUR = 20;
const LC_PER_DAY = 100;
const RECHECK_DAYS = 7;
const BLOCK_KEY = "privacy_xon_block";
const UA = "PearlOS-Privacy/1.0 (self-hosted personal use)";

type Block = { since: string; until: string; reason: string };

/** Set when the breach database says we have asked too often. Nothing is checked again until it lifts. */
export async function breachChecksPaused(): Promise<Block | null> {
  const [row] = await db.select().from(t.settings).where(eq(t.settings.key, BLOCK_KEY));
  const b = (row?.value as Block | undefined) ?? null;
  if (b && new Date(b.until).getTime() > Date.now()) return b;
  return null;
}

async function pauseBreachChecks(reason: string, minutes = 60) {
  const value: Block = { since: new Date().toISOString(), until: new Date(Date.now() + minutes * 60_000).toISOString(), reason };
  await db.insert(t.settings).values({ key: BLOCK_KEY, value }).onConflictDoUpdate({ target: t.settings.key, set: { value } });
}

/**
 * How much of the allowance has been used, counted from the record of checks actually made rather than
 * from a tally kept somewhere. A tally would need resetting, could drift from the truth and would be a
 * second version of it. Counting the rows cannot drift and survives the computer being restarted.
 */
async function spendSoFar(providers: string[] = ["xon", "xon_analytics"]) {
  const [row] = await db.select({
    hour: sql<number>`count(*) filter (where at > now() - interval '1 hour')::int`,
    day: sql<number>`count(*) filter (where at > now() - interval '24 hours')::int`,
  }).from(t.privacySweeps).where(inArray(t.privacySweeps.provider, providers));
  return { hour: row?.hour ?? 0, day: row?.day ?? 0 };
}

/**
 * Writes down that a call is about to be made, before making it, and hands back how to record the
 * outcome. Counting it first means a process stopped halfway through has still spent its share: the
 * other way round would undercount and then overspend after a crash.
 */
async function beginCall(provider: string, identityId: string | null) {
  const [row] = await db.insert(t.privacySweeps)
    .values({ identityId, provider, ok: false, error: "no answer yet" }).returning({ id: t.privacySweeps.id });
  const id = row!.id;
  return async (outcome: { ok: boolean; code?: number | null; found?: number; error?: string | null }) => {
    await db.update(t.privacySweeps).set({
      ok: outcome.ok, code: outcome.code ?? null, found: outcome.found ?? 0, error: outcome.error ?? null,
    }).where(eq(t.privacySweeps.id, id));
  };
}

const hibpKey = () => getSecret("HIBP_API_KEY");

/**
 * Asks the second free service. It names far more breaches than the first, each with a month, but it
 * describes them only as one combined list of detail kinds. Breadth from here, detail from elsewhere.
 */
async function leakCheckOnce(identityId: string, address: string) {
  const done = await beginCall("leakcheck", identityId);
  try {
    const r = await safeFetch(`https://leakcheck.io/api/public?check=${address}`, {
      headers: { "user-agent": UA, accept: "application/json" }, signal: AbortSignal.timeout(20_000), cache: "no-store",
    });
    if (!r.ok) { await done({ ok: false, code: r.status, error: `the second breach service answered ${r.status}` }); return null; }
    const read = parseLeakCheck(await r.json().catch(() => ({})));
    await done({ ok: true, code: r.status, found: read.sources.length });
    return read;
  } catch (e) { await done({ ok: false, error: (e as Error).message }); return null; }
}

type AddressResult = { ok: boolean; exposures: ReadExposure[]; fields: string[]; records: number; calls: number; error?: string };

/** Asks about one address, using every free source available, and merges what comes back. */
async function checkOneAddress(identity: PrivacyIdentity): Promise<AddressResult> {
  const address = encodeURIComponent(identity.value ?? identity.normalised);
  const key = await hibpKey();
  const exposures: ReadExposure[] = [];
  let fields: string[] = [];
  let records = 0;
  let calls = 0;
  let anyOk = false;
  const problems: string[] = [];

  // breadth first, from the service that knows the most breach names
  const lcSpend = await spendSoFar(["leakcheck"]);
  if (lcSpend.hour < LC_PER_HOUR && lcSpend.day < LC_PER_DAY) {
    calls++;
    const lc = await leakCheckOnce(identity.id, address);
    if (lc) {
      anyOk = true;
      exposures.push(...lc.sources);
      fields = lc.fields;
      records = lc.found;
    } else problems.push("the second breach service did not answer");
  }

  await new Promise((r) => setTimeout(r, XON_GAP_MS));

  // then detail, from whichever service can describe each breach
  if (key) {
    const done = await beginCall("hibp", identity.id);
    calls++;
    try {
      const r = await safeFetch(`https://haveibeenpwned.com/api/v3/breachedaccount/${address}?truncateResponse=false`, {
        headers: { "hibp-api-key": key, "user-agent": UA, accept: "application/json" },
        signal: AbortSignal.timeout(20_000), cache: "no-store",
      });
      if (r.status === 404) { await done({ ok: true, code: 404, found: 0 }); anyOk = true; }
      else if (!r.ok) { await done({ ok: false, code: r.status, error: `answered ${r.status}` }); problems.push(`the reference service answered ${r.status}`); }
      else { const found = parseHibpAccount(await r.json()); await done({ ok: true, code: 200, found: found.length }); exposures.push(...found); anyOk = true; }
    } catch (e) { const why = (e as Error).message; await done({ ok: false, error: why }); problems.push(why); }
    return { ok: anyOk, exposures, fields, records, calls, error: problems[0] };
  }

  const done = await beginCall("xon", identity.id);
  calls++;
  let names: string[] = [];
  try {
    const r = await safeFetch(`https://api.xposedornot.com/v1/check-email/${address}`, {
      headers: { "user-agent": UA, accept: "application/json" }, signal: AbortSignal.timeout(20_000), cache: "no-store",
    });
    if (r.status === 429) {
      await done({ ok: false, code: 429, error: "asked too often" });
      await pauseBreachChecks("The breach database asked us to slow down.");
      problems.push("asked too often");
    } else if (r.status !== 200 && r.status !== 404) {
      // A body saying "not found" is a clean answer, not a failure, and it arrives with a 200 as often
      // as a 404. Reading the status instead of the body would mark every clean address as broken.
      await done({ ok: false, code: r.status, error: `the breach database answered ${r.status}` });
      problems.push(`the breach database answered ${r.status}`);
    } else {
      const read = parseCheckEmail(await r.json().catch(() => ({})));
      names = read.names;
      await done({ ok: true, code: r.status, found: names.length });
      anyOk = true;
    }
  } catch (e) { const why = (e as Error).message; await done({ ok: false, error: why }); problems.push(why); }

  if (names.length) {
    await new Promise((r) => setTimeout(r, XON_GAP_MS));
    const done2 = await beginCall("xon_analytics", identity.id);
    calls++;
    let detailed: ReadExposure[] = [];
    try {
      const r = await safeFetch(`https://api.xposedornot.com/v1/breach-analytics?email=${address}`, {
        headers: { "user-agent": UA, accept: "application/json" }, signal: AbortSignal.timeout(20_000), cache: "no-store",
      });
      if (r.status === 429) { await done2({ ok: false, code: 429, error: "asked too often" }); await pauseBreachChecks("The breach database asked us to slow down."); }
      else if (r.ok) { detailed = parseBreachAnalytics(await r.json().catch(() => ({}))); await done2({ ok: true, code: r.status, found: detailed.length }); }
      else await done2({ ok: false, code: r.status, error: `answered ${r.status}` });
    } catch (e) { await done2({ ok: false, error: (e as Error).message }); }

    // the described ones first, so the plain names never overwrite them when duplicates are removed
    exposures.push(...detailed);
    exposures.push(...names.map((n) => ({
      breachName: n, breachKey: breachKeyOf(n), dataClasses: [], passwordRisk: null,
      xposedYear: null, xposedRecords: null, industry: null, domain: null, severity: "warning",
      source: "xon_check",
    })));
  }

  return { ok: anyOk, exposures, fields, records, calls, error: problems[0] };
}

/** Writes findings down without ever duplicating them: asking again simply updates what is already there. */
/**
 * The source that knows the most breach names says least about each one. Rather than leave those as
 * bare names, each is looked up in the public breach list already downloaded, which is free, instant
 * and offline. Anything still unknown keeps an empty list and says so on screen: better than guessing.
 */
async function enrichFromCatalogue(rows: ReadExposure[]) {
  const missing = [...new Set(rows.filter((r) => r.dataClasses.length === 0).map((r) => r.breachKey))];
  if (!missing.length) return rows;
  const known = await db.select({
    key: t.privacyBreaches.key, data: t.privacyBreaches.exposedData, risk: t.privacyBreaches.passwordRisk,
    domain: t.privacyBreaches.domain, industry: t.privacyBreaches.industry,
  }).from(t.privacyBreaches).where(inArray(t.privacyBreaches.key, missing));
  const byKey = new Map(known.map((k) => [k.key, k]));
  return rows.map((r) => {
    if (r.dataClasses.length) return r;
    const k = byKey.get(r.breachKey);
    if (!k || !k.data.length) return r;
    return { ...r, dataClasses: k.data, passwordRisk: r.passwordRisk ?? k.risk, domain: r.domain ?? k.domain, industry: r.industry ?? k.industry, severity: severityFor(k.data, k.risk) };
  });
}

async function recordExposures(identityId: string, found: ReadExposure[]) {
  const unique = await enrichFromCatalogue(dedupeExposures(found));
  if (!unique.length) return 0;
  let fresh = 0;
  // in batches, because an address that has been in hundreds of leaks would otherwise make one
  // enormous statement, and because the database will not update the same row twice in one go
  for (let i = 0; i < unique.length; i += 200) fresh += await writeExposures(identityId, unique.slice(i, i + 200));
  return fresh;
}

async function writeExposures(identityId: string, found: ReadExposure[]) {
  const rows = await db.insert(t.privacyExposures).values(found.map((f) => ({
    identityId, breachKey: f.breachKey, breachName: f.breachName, dataClasses: f.dataClasses,
    passwordRisk: f.passwordRisk, xposedYear: f.xposedYear, xposedRecords: f.xposedRecords,
    industry: f.industry, domain: f.domain, severity: f.severity, source: f.source ?? "xon_check", raw: null,
  }))).onConflictDoUpdate({
    target: [t.privacyExposures.identityId, t.privacyExposures.breachName],
    set: {
      dataClasses: sql`excluded.data_classes`, passwordRisk: sql`excluded.password_risk`,
      xposedYear: sql`excluded.xposed_year`, xposedRecords: sql`excluded.xposed_records`,
      severity: sql`excluded.severity`, lastSeenAt: new Date(),
    },
  }).returning({ id: t.privacyExposures.id, firstSeen: t.privacyExposures.createdAt });
  // anything whose first sighting is this minute is new rather than seen again
  return rows.filter((r) => Date.now() - new Date(r.firstSeen).getTime() < 60_000).length;
}

let sweepRunning = false;

/**
 * Works through the addresses that are due a check, a few at a time, and stops as soon as the share of
 * the free allowance for this hour is used. It picks up where it left off by itself: which addresses
 * are due is worked out from when each was last checked, so nothing has to remember a position and a
 * computer that was asleep for a week simply carries on.
 */
export async function runBreachSweep() {
  if (sweepRunning) return "The previous check is still running";
  sweepRunning = true;
  try {
    const paused = await breachChecksPaused();
    if (paused) return `Paused until ${new Date(paused.until).toLocaleTimeString("en-GB")}: ${paused.reason}`;

    const paid = !!(await hibpKey());
    const spent = await spendSoFar();
    // each address costs up to two calls at the rationed service, so the allowance is divided in two
    const room = paid ? 10 : Math.max(0, Math.min(XON_PER_RUN, Math.floor((XON_PER_HOUR - spent.hour) / 2), Math.floor((XON_PER_DAY - spent.day) / 2)));
    if (room <= 0) return `Waiting for the free allowance to refill. We keep to ${XON_PER_HOUR} checks an hour and ${XON_PER_DAY} a day, and ${spent.hour} have been used this hour.`;

    const due = await db.select().from(t.privacyIdentities).where(and(
      eq(t.privacyIdentities.kind, "email"),
      eq(t.privacyIdentities.monitor, true),
      or(isNull(t.privacyIdentities.lastCheckedAt), lte(t.privacyIdentities.lastCheckedAt, new Date(Date.now() - RECHECK_DAYS * 864e5))),
    )).orderBy(asc(sql`coalesce(${t.privacyIdentities.lastCheckedAt}, 'epoch')`)).limit(room);

    if (!due.length) return "Every address has been checked recently. Nothing was due.";

    let checked = 0, fresh = 0, failed = 0;
    const problems: string[] = [];
    for (const identity of due) {
      if (checked + failed >= room) break;
      if (checked + failed > 0) await new Promise((r) => setTimeout(r, XON_GAP_MS));
      const res = await checkOneAddress(identity);
      if (!res.ok) { failed++; if (res.error) problems.push(res.error); continue; }
      checked++;
      fresh += await recordExposures(identity.id, res.exposures);
      await db.update(t.privacyIdentities).set({
        lastCheckedAt: new Date(),
        ...(res.fields.length ? { leakedFields: res.fields } : {}),
        ...(res.records ? { leakRecords: res.records } : {}),
        ...(res.exposures.length ? { lastFoundAt: new Date() } : {}),
      }).where(eq(t.privacyIdentities.id, identity.id));
    }

    // counts only: never which address, never which breach
    await logActivity({ actorType: "SYSTEM", action: "privacy.sweep", entity: "privacy", summary: `Breach check: ${checked} addresses checked, ${fresh} new findings${failed ? `, ${failed} did not answer` : ""}` });
    if (fresh > 0) await notify("Pearl OS found a new data breach", `${fresh} new ${fresh === 1 ? "finding" : "findings"} on your Privacy page. Nothing has been sent anywhere.`).catch(() => {});
    return `${checked} addresses checked, ${fresh} new findings${failed ? `, ${failed} did not answer (${problems.slice(0, 2).join("; ")})` : ""}`;
  } finally { sweepRunning = false; }
}

/** Downloads the public list of known breaches, so a finding can be explained without asking about your addresses again. */
export async function refreshBreachCatalogue() {
  const got: ReadCatalogue[] = [];
  const notes: string[] = [];
  const grab = async (url: string, headers: Record<string, string>, read: (j: unknown) => ReadCatalogue[], label: string) => {
    try {
      const r = await safeFetch(url, { headers: { "user-agent": UA, accept: "application/json", ...headers }, signal: AbortSignal.timeout(30_000), cache: "no-store" });
      if (!r.ok) { notes.push(`${label} answered ${r.status}`); return; }
      got.push(...read(await r.json()));
    } catch (e) { notes.push(`${label}: ${(e as Error).message}`); }
  };
  await grab("https://haveibeenpwned.com/api/v3/breaches", {}, parseHibpCatalogue, "haveibeenpwned.com");
  await grab("https://api.xposedornot.com/v1/breaches", {}, parseXonCatalogue, "the free breach list");
  if (!got.length) return `Could not download the breach list. ${notes.join("; ")}`;

  // one row per breach; whichever source described it last wins, and both are credited on the page
  const byKey = new Map<string, ReadCatalogue>();
  for (const b of got) if (b.key) byKey.set(b.key, { ...(byKey.get(b.key) ?? b), ...b });
  const rows = [...byKey.values()];
  for (let i = 0; i < rows.length; i += 500) {
    await db.insert(t.privacyBreaches).values(rows.slice(i, i + 500).map((b) => ({
      key: b.key, name: b.name, domain: b.domain, industry: b.industry, description: b.description,
      breachedDate: b.breachedDate, exposedRecords: b.exposedRecords, exposedData: b.exposedData,
      passwordRisk: b.passwordRisk, verified: b.verified, sensitive: b.sensitive, source: b.source, fetchedAt: new Date(),
    }))).onConflictDoUpdate({
      target: t.privacyBreaches.key,
      set: { name: sql`excluded.name`, domain: sql`excluded.domain`, description: sql`excluded.description`, exposedData: sql`excluded.exposed_data`, exposedRecords: sql`excluded.exposed_records`, fetchedAt: new Date() },
    });
  }
  return `${rows.length} known breaches on file${notes.length ? `. ${notes.join("; ")}` : ""}`;
}

/* ---------------- the clock ---------------- */

/**
 * Asks one question: what has already run out of time, whenever now happens to be. It never asks
 * whether yesterday's check ran, so a computer that was switched off for a fortnight finds every
 * missed deadline the moment it wakes, in one pass. Running it twice in a minute changes nothing,
 * because each change requires the old state to still be there.
 */
export async function runPrivacyDeadlines() {
  const open = ["sent", "acknowledged", "in_progress"];
  const overdue = await db.update(t.privacyRequests)
    .set({ status: "no_response" })
    .where(and(
      inArray(t.privacyRequests.status, open),
      sql`coalesce(${t.privacyRequests.extendedTo}, ${t.privacyRequests.dueAt}) <= now()`,
    ))
    .returning({ id: t.privacyRequests.id, target: t.privacyRequests.targetName, notified: t.privacyRequests.overdueNotifiedAt });

  const toEscalate = await db.select({ id: t.privacyRequests.id, target: t.privacyRequests.targetName })
    .from(t.privacyRequests)
    .where(and(
      inArray(t.privacyRequests.status, ["no_response", "refused"]),
      isNull(t.privacyRequests.escalateNotifiedAt),
      sql`${t.privacyRequests.escalateAt} <= now()`,
    ));

  const fresh = overdue.filter((r) => !r.notified);
  if (fresh.length) {
    await db.update(t.privacyRequests).set({ overdueNotifiedAt: new Date() })
      .where(inArray(t.privacyRequests.id, fresh.map((r) => r.id)));
  }
  if (toEscalate.length) {
    await db.update(t.privacyRequests).set({ escalateNotifiedAt: new Date() })
      .where(inArray(t.privacyRequests.id, toEscalate.map((r) => r.id)));
  }

  // One message covering everything that elapsed, however long the gap was, rather than one per day missed.
  if (fresh.length || toEscalate.length) {
    const lines = [
      fresh.length ? `${fresh.length} removal ${fresh.length === 1 ? "request has" : "requests have"} passed the one month they are allowed: ${fresh.map((r) => r.target).join(", ")}.` : "",
      toEscalate.length ? `${toEscalate.length} ${toEscalate.length === 1 ? "is" : "are"} now worth taking to the regulator: ${toEscalate.map((r) => r.target).join(", ")}.` : "",
    ].filter(Boolean).join("\n");
    await notify("Data removal requests are overdue", lines).catch(() => {});
    await logActivity({ actorType: "SYSTEM", action: "privacy.deadlines", entity: "privacy", summary: `${fresh.length} removal requests passed their deadline, ${toEscalate.length} ready to escalate` });
  }
  if (!overdue.length && !toEscalate.length) return "Nothing is overdue";
  return `${overdue.length} marked as no reply, ${toEscalate.length} ready to take further`;
}

/** Organisations often put details back a few months later, so each finished request gets looked at again. */
export async function runPrivacyRechecks() {
  const due = await db.select({ id: t.privacyRequests.id, target: t.privacyRequests.targetName })
    .from(t.privacyRequests)
    .where(and(inArray(t.privacyRequests.status, ["complete", "partial"]), sql`${t.privacyRequests.recheckAt} <= now()`));
  if (!due.length) return "Nothing is due a second look";
  await notify("Time to check a few removals again", `Please look again at: ${due.map((r) => r.target).join(", ")}. Details are often put back quietly a few months after they are taken down.`).catch(() => {});
  await db.update(t.privacyRequests).set({ recheckAt: null }).where(inArray(t.privacyRequests.id, due.map((r) => r.id)));
  return `${due.length} worth looking at again`;
}

/** For the number beside Privacy in the sidebar. Worked out from the dates, so it is right even if no check has ever run. */
export async function overdueCount(userId: string) {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(t.privacyRequests).where(and(
    eq(t.privacyRequests.ownerId, userId),
    inArray(t.privacyRequests.status, ["sent", "acknowledged", "in_progress", "no_response"]),
    sql`coalesce(${t.privacyRequests.extendedTo}, ${t.privacyRequests.dueAt}) <= now()`,
  ));
  return row?.n ?? 0;
}

/** Fixes the clock when a request goes out. Exported so the page and slice two use the same arithmetic. */
export function startTheClock(sentAt: Date, responseDays = 30) {
  return { sentAt, ...dueDatesFor(sentAt, responseDays), tag: requestTag() };
}

/** A fingerprint of what was sent, so a record that was altered later can be spotted without unlocking it. */
export const fingerprint = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

/**
 * Checks one address straight away because somebody asked. It still counts against the same free
 * allowance as the background check, so a person pressing the button repeatedly cannot starve it.
 */
export async function checkAddressNow(identityId: string, userId: string) {
  const [identity] = await db.select().from(t.privacyIdentities)
    .where(and(eq(t.privacyIdentities.id, identityId), eq(t.privacyIdentities.ownerId, userId)));
  if (!identity) return "That address is not on your list";
  const paused = await breachChecksPaused();
  if (paused) return `Paused until ${new Date(paused.until).toLocaleTimeString("en-GB")}: ${paused.reason}`;
  if (!(await hibpKey())) {
    const spent = await spendSoFar();
    if (spent.hour >= XON_PER_HOUR || spent.day >= XON_PER_DAY) return "The free allowance is used up for now. It refills within the hour.";
  }
  const res = await checkOneAddress(identity);
  if (!res.ok) return `The breach database did not answer: ${res.error ?? "no reason given"}`;
  const fresh = await recordExposures(identity.id, res.exposures);
  await db.update(t.privacyIdentities).set({
    lastCheckedAt: new Date(),
    ...(res.fields.length ? { leakedFields: res.fields } : {}),
    ...(res.records ? { leakRecords: res.records } : {}),
    ...(res.exposures.length ? { lastFoundAt: new Date() } : {}),
  }).where(eq(t.privacyIdentities.id, identity.id));
  return res.exposures.length
    ? `Found in ${res.exposures.length} known ${res.exposures.length === 1 ? "breach" : "breaches"}${fresh ? `, ${fresh} of them new` : ""}`
    : "Checked: nothing found in this database";
}

/** The last thing that went wrong while checking an address, so a failure is never shown as "nothing found". */
export async function lastCheckProblem(identityId: string) {
  const [row] = await db.select({ at: t.privacySweeps.at, error: t.privacySweeps.error, ok: t.privacySweeps.ok })
    .from(t.privacySweeps).where(eq(t.privacySweeps.identityId, identityId))
    .orderBy(sql`at desc`).limit(1);
  return row && !row.ok ? row : null;
}

/**
 * Fetches the block of leaked password fingerprints that begins with these five characters.
 *
 * This is how a password is checked without anybody ever seeing it. The browser works out the
 * fingerprint of the password, sends only its first five characters, and compares the rest itself
 * against what comes back. Roughly eight hundred fingerprints share any given five characters, so
 * neither this computer nor the service on the other end can tell which one was being asked about.
 * The password, and even its full fingerprint, never leave the browser.
 */
export async function pwnedPasswordRange(prefix: string) {
  if (!/^[0-9A-F]{5}$/.test(prefix)) throw new Error("That is not a valid fingerprint prefix.");
  const r = await safeFetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
    // padding adds decoy entries, so the size of the answer gives nothing away either
    headers: { "user-agent": UA, "Add-Padding": "true" }, signal: AbortSignal.timeout(15_000), cache: "no-store",
  });
  if (!r.ok) throw new Error(`The password service answered ${r.status}.`);
  return r.text();
}

/* ---------------- writing to them ---------------- */

/**
 * Gathers your details into the shape a letter needs.
 *
 * Identity numbers are deliberately left out. A removal letter has to carry enough for them to find
 * your record, and a National Insurance or passport number is both more than that and the single
 * worst thing to hand to an organisation you are trying to get away from. Several of these companies
 * treat a "verification" step as a chance to collect more. Name, addresses and email are enough.
 */
async function letterDetailsFor(user: { id: string; name: string }, targetName: string, legalBasis: string, tag: string) {
  const rows = await db.select().from(t.privacyIdentities).where(mine(user.id));
  const of = (kind: string) => rows.filter((r) => r.kind === kind);
  const names = of("name").map((r) => r.value ?? "").filter(Boolean);
  const details: LetterDetails = {
    targetName, legalBasis, tag,
    fullName: names[0] ?? user.name,
    otherNames: names.slice(1),
    emails: of("email").map((r) => r.value ?? "").filter(Boolean),
    phones: of("phone").map((r) => r.value ?? "").filter(Boolean),
    addresses: of("address").map((r) => ({
      line: [r.value, ukPostcode(r.postcode)].filter(Boolean).join(" "),
      from: londonDate(r.validFrom),
      to: londonDate(r.validTo),
    })).filter((a) => a.line),
    dob: of("dob")[0]?.value ?? null,
    today: new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" }).format(new Date()),
  };
  return { details, identityIds: rows.map((r) => r.id) };
}

/** A short code nobody else is using, so a reply quoting it can only belong to one request. */
async function freeTag() {
  for (let i = 0; i < 6; i++) {
    const tag = requestTag();
    const [taken] = await db.select({ id: t.privacyRequests.id }).from(t.privacyRequests).where(eq(t.privacyRequests.tag, tag));
    if (!taken) return tag;
  }
  return `PRV-${Date.now().toString(36).toUpperCase().slice(-5)}`;
}

/** Writes the letter for one organisation and keeps it as a draft. Nothing is sent. */
export async function createDraftRequest(user: { id: string; name: string }, targetId: string) {
  const [target] = await db.select().from(t.privacyTargets).where(eq(t.privacyTargets.id, targetId));
  if (!target) return "That organisation is not on the checklist.";
  const [already] = await db.select({ id: t.privacyRequests.id }).from(t.privacyRequests)
    .where(and(eq(t.privacyRequests.ownerId, user.id), eq(t.privacyRequests.targetId, targetId), inArray(t.privacyRequests.status, ["draft", "sent", "acknowledged", "in_progress"])));
  if (already) return `There is already an open request to ${target.name}.`;

  const tag = await freeTag();
  const { details, identityIds } = await letterDetailsFor(user, target.name, target.legalBasis, tag);
  if (!details.emails.length && !details.addresses.length) return "Add at least one email address or postal address first, otherwise they cannot find your record.";

  const { subject, body } = draftLetter(details);
  const kind = target.legalBasis.includes("21") ? "objection" : target.legalBasis === "source_optout" ? "optout" : target.legalBasis === "pecr" ? "optout" : "erasure";
  const [req] = await db.insert(t.privacyRequests).values({
    ownerId: user.id, targetId: target.id, targetName: target.name, tag, kind,
    legalBasis: target.legalBasis, identityIds, channel: target.method,
    status: "draft", draftSubject: subject, draftBody: body,
  }).returning({ id: t.privacyRequests.id });

  await db.insert(t.privacyEvents).values({
    requestId: req!.id, kind: "drafted", direction: "out", actor: user.name,
    subject, bodyEnc: encrypt(body), sha256: fingerprint(body),
  });
  return `Drafted a letter to ${target.name}. Read it before you send it.`;
}

/**
 * Looks on their own website for the address data protection requests should go to.
 *
 * A general enquiries address is a guess rather than a finding, so it is offered on screen but never
 * saved as checked: a letter sent to the wrong inbox still burns a month of the clock while you wait
 * for an answer that is never coming.
 */
export async function findPrivacyContact(targetId: string) {
  const [target] = await db.select().from(t.privacyTargets).where(eq(t.privacyTargets.id, targetId));
  if (!target) return "That organisation is not on the checklist.";
  const url = target.privacyPolicyUrl ?? target.website;
  if (!url) return `No website on file for ${target.name}. Add their privacy page and try again.`;
  try {
    const r = await safeFetch(url, {
      headers: { "user-agent": UA, accept: "text/html" }, signal: AbortSignal.timeout(20_000), cache: "no-store",
    });
    if (!r.ok) return `${target.name}'s site answered ${r.status}. Look the contact up by hand.`;
    const html = (await r.text()).slice(0, 400_000);
    const text = html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ");
    const found = pickPrivacyContact(text, new URL(url).hostname);
    if (found.best) {
      await db.update(t.privacyTargets)
        .set({ contactEmail: found.best, method: "email", contactVerifiedAt: new Date() })
        .where(eq(t.privacyTargets.id, targetId));
      return `Found ${found.best} on their site.`;
    }
    if (found.candidates.length) return `Nothing clearly meant for data protection. Addresses on that page: ${found.candidates.join(", ")}. Check one by hand before using it.`;
    return `No address on that page. Try their privacy policy, or the regulator's register.`;
  } catch (e) {
    return `Could not read their site: ${(e as Error).message}`;
  }
}

/** Starts the clock. Called once you have actually sent the letter, by whatever route. */
export async function markRequestSent(user: { id: string; name: string }, requestId: string, how: string) {
  const [req] = await db.select().from(t.privacyRequests)
    .where(and(eq(t.privacyRequests.id, requestId), eq(t.privacyRequests.ownerId, user.id)));
  if (!req || req.status !== "draft") return "That request is not waiting to be sent.";
  const [target] = req.targetId ? await db.select().from(t.privacyTargets).where(eq(t.privacyTargets.id, req.targetId)) : [];
  const sentAt = new Date();
  const { dueAt, escalateAt } = dueDatesFor(sentAt, target?.responseDays ?? 30);
  await db.update(t.privacyRequests)
    .set({ status: "sent", sentAt, dueAt, escalateAt, channel: how })
    .where(eq(t.privacyRequests.id, requestId));
  await db.insert(t.privacyEvents).values({
    requestId, kind: "sent", direction: "out", channel: how, actor: user.name,
    subject: req.draftSubject, bodyEnc: req.draftBody ? encrypt(req.draftBody) : null,
    sha256: req.draftBody ? fingerprint(req.draftBody) : null,
  });
  return `Clock started. They have until ${new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" }).format(dueAt)} to answer.`;
}

/* ---------------- sending, and hearing back ---------------- */

/**
 * Sends one request from one of your own mailboxes. This is the only place in the module that sends
 * anything, deliberately, so the rule that nothing goes out without you pressing a button holds by
 * inspection rather than by memory.
 *
 * It is not routed through the ordinary approvals queue even though that queue exists and does
 * something similar. Two reasons from the code: queueVisibleTo lets any colleague with the Approvals
 * module read an item whose source is not "email", and approveAndSend writes the whole message body
 * into the activity log. Both are right for business mail and wrong for this.
 */
export async function sendPrivacyRequest(user: Pick<User, "id" | "name" | "role" | "modules">, requestId: string, mailAccountId: string) {
  const [req] = await db.select().from(t.privacyRequests)
    .where(and(eq(t.privacyRequests.id, requestId), eq(t.privacyRequests.ownerId, user.id)));
  if (!req) return "That letter is not yours.";
  if (req.status !== "draft") return "That letter has already gone.";
  if (!req.draftBody || !req.draftSubject) return "There is nothing written yet.";

  const [target] = req.targetId ? await db.select().from(t.privacyTargets).where(eq(t.privacyTargets.id, req.targetId)) : [];
  const to = target?.contactEmail ?? target?.dpoEmail;
  if (!to) return `No email address on file for ${req.targetName}. Use "find the address", or send it through their form instead and then press "submitted their form".`;

  const account = await mailAccountFor(user, mailAccountId);
  if (!account) return "That mailbox is not one you can send from.";

  let messageId: string | undefined;
  try {
    messageId = await sendMail(account, { to, subject: req.draftSubject, text: req.draftBody });
  } catch (e) {
    return `It would not send: ${(e as Error).message}`;
  }

  const sentAt = new Date();
  const { dueAt, escalateAt } = dueDatesFor(sentAt, target?.responseDays ?? 30);
  await db.update(t.privacyRequests).set({
    status: "sent", sentAt, dueAt, escalateAt, channel: "email",
    messageId: messageId ?? null, threadRefs: messageId ? [messageId] : [], mailAccountId: account.id,
  }).where(eq(t.privacyRequests.id, requestId));

  await db.insert(t.privacyEvents).values({
    requestId, kind: "sent", direction: "out", channel: "email", actor: user.name,
    subject: req.draftSubject, bodyEnc: encrypt(req.draftBody), sha256: fingerprint(req.draftBody),
    toAddress: to, fromAddress: account.email, messageId: messageId ?? null,
  });
  await logActivity({ userId: user.id, action: "privacy.sent", entity: "privacy", summary: `${user.name} sent a removal request to ${req.targetName}` });
  return `Sent to ${to}. They have until ${new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" }).format(dueAt)} to answer.`;
}

/**
 * Is this incoming message a reply to one of our requests? If it is, it is recorded against that
 * request and kept out of the shared approvals queue, because a broker's reply quotes your entire
 * letter back at you, name, addresses and all.
 *
 * Matched four ways, strongest first. Help desks routinely strip threading headers and answer from a
 * ticket address, which is why the short code in the subject line exists at all.
 */
export async function matchPrivacyReply(m: NewMail, mailAccountId: string) {
  const open = await db.select().from(t.privacyRequests)
    .where(inArray(t.privacyRequests.status, ["sent", "acknowledged", "in_progress", "no_response", "escalated"]));
  if (!open.length) return false;

  const haystack = `${m.references ?? ""} ${m.inReplyTo ?? ""}`;
  const subject = m.subject ?? "";
  const fromDomain = (m.fromEmail ?? "").split("@")[1]?.toLowerCase() ?? "";

  let hit = open.find((r) => r.threadRefs.some((ref) => ref && haystack.includes(ref)) || (r.messageId && haystack.includes(r.messageId)));
  if (!hit) hit = open.find((r) => r.tag && subject.toUpperCase().includes(r.tag));
  if (!hit && fromDomain) {
    const sameBox = open.filter((r) => r.mailAccountId === mailAccountId);
    const withDomain = await Promise.all(sameBox.map(async (r) => {
      if (!r.targetId) return null;
      const [tg] = await db.select({ email: t.privacyTargets.contactEmail, site: t.privacyTargets.website })
        .from(t.privacyTargets).where(eq(t.privacyTargets.id, r.targetId));
      const theirs = [tg?.email?.split("@")[1], tg?.site ? new URL(tg.site).hostname.replace(/^www\./, "") : null].filter(Boolean) as string[];
      return theirs.some((d) => fromDomain === d || fromDomain.endsWith(`.${d}`)) ? r : null;
    }));
    hit = withDomain.find((r): r is NonNullable<typeof r> => r !== null);
  }
  if (!hit) return false;

  const intent = readReplyIntent(subject, m.text ?? "");
  const moved = statusForIntent(intent);
  await db.insert(t.privacyEvents).values({
    requestId: hit.id, kind: "reply", direction: "in", channel: "email", actor: m.fromName || m.fromEmail || "them",
    subject, bodyEnc: encrypt(m.text ?? ""), sha256: fingerprint(m.text ?? ""),
    fromAddress: m.fromEmail ?? null, messageId: m.messageId, inReplyTo: m.inReplyTo,
    meta: { read_as: intent },
  });
  await db.update(t.privacyRequests).set({
    status: moved.status,
    ...(moved.outcome ? { outcome: moved.outcome } : {}),
    acknowledgedAt: hit.acknowledgedAt ?? new Date(),
    ...(moved.status === "complete" ? { completedAt: new Date(), recheckAt: new Date(Date.now() + 180 * 864e5) } : {}),
    ...(m.messageId ? { threadRefs: [...hit.threadRefs, m.messageId] } : {}),
  }).where(eq(t.privacyRequests.id, hit.id));

  await logActivity({ actorType: "SYSTEM", action: "privacy.reply", entity: "privacy", summary: `${hit.targetName} replied to a removal request; read as ${intent.replace(/_/g, " ")}` });
  await notify("A reply about your personal data", `${hit.targetName} has replied. It reads as: ${intent.replace(/_/g, " ")}. The letter and the reply are on your Privacy page.`).catch(() => {});
  return true;
}

/**
 * Looks through a mailbox for replies the inbox watcher never saw.
 *
 * It only ever reads new mail from INBOX, and only forward of a watermark, so a reply that was filed
 * into a folder, landed in spam, or arrived while the mailbox was not being watched is invisible to
 * it for good. This searches by the short code instead, across the folders replies usually end up in.
 */
export async function huntForReplies(user: Pick<User, "id" | "name" | "role" | "modules">, mailAccountId: string) {
  const account = await mailAccountFor(user, mailAccountId);
  if (!account) return "That mailbox is not one you can read.";
  const open = await db.select().from(t.privacyRequests).where(and(
    eq(t.privacyRequests.ownerId, user.id),
    inArray(t.privacyRequests.status, ["sent", "acknowledged", "in_progress", "no_response", "escalated"]),
  ));
  if (!open.length) return "No letters are waiting on a reply.";
  const { listMessages } = await import("./mail");
  let found = 0;
  const looked: string[] = [];
  for (const folder of ["INBOX", "Junk", "Spam", "Archive"]) {
    for (const req of open) {
      try {
        const rows = await listMessages(account, folder, req.tag, 10);
        if (!rows.length) continue;
        looked.push(folder);
        found += rows.length;
      } catch { /* a folder that does not exist on this server is not an error worth showing */ }
    }
  }
  return found
    ? `Found ${found} message${found === 1 ? "" : "s"} quoting one of your reference codes in ${[...new Set(looked)].join(", ")}. Open that mailbox in Inbox to read them.`
    : "Nothing quoting your reference codes in the usual folders.";
}
