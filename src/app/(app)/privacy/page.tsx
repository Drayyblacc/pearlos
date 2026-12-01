import { and, asc, desc, eq, sql } from "drizzle-orm";
import { ShieldAlert, Search, RefreshCw, Trash2, Eye, EyeOff } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { db, t } from "@/db";
import { getSettings } from "@/lib/settings";
import { PageHead } from "@/components/ui";
import { Act } from "@/components/Act";
import { ActSay, ConfirmButton, CopyButton, FormSay, PasswordCheck } from "@/components/PrivacyBits";
import { ago, date } from "@/lib/format";
import { breachChecksPaused, ensurePrivacyTargets, mine } from "@/lib/privacy";
import { getSecret } from "@/lib/secrets";
import { myMailAccounts } from "@/lib/mail";
import { tidyLeakFields } from "@/lib/privacytext";
import {
  addIdentity, addManyIdentities, checkOneNow, deleteIdentity, discardDraft, draftRequest, findContact,
  huntReplies, markSent, passwordRange, recordFinding, refreshCatalogueNow, resolveExposure, saveDraft,
  sendFromPearl, sweepNow, toggleMonitor,
} from "@/actions/privacy";
import { icoRegisterSearch } from "@/lib/privacytext";

export const dynamic = "force-dynamic";

const KIND_LABEL: Record<string, string> = {
  email: "Email address", phone: "Phone number", address: "Postal address", name: "Name",
  dob: "Date of birth", nino: "National Insurance number", passport: "Passport number",
  driving_licence: "Driving licence number", username: "Username",
};

// What can actually be looked up, and with what. The free databases only accept an email address:
// a phone number comes back "could not determine search type" and a name "invalid characters".
// A paid LeakCheck key adds phone and username. Everything else is only ever used to write letters.
const FREE_SEARCHABLE = ["email"];
const PAID_SEARCHABLE = ["email", "phone", "username"];

const SOURCE_LABEL: Record<string, string> = {
  xon_check: "the free breach database", xon_analytics: "the free breach database, detailed answer",
  leakcheck: "the second free breach service", hibp: "Have I Been Pwned", manual: "you, by hand",
};

const BASIS_PLAIN: Record<string, string> = {
  uk_gdpr_17: "Ask for erasure. They may have lawful grounds to refuse some of it.",
  eu_gdpr_17: "Ask for erasure under EU rules. They may have lawful grounds to refuse some of it.",
  uk_gdpr_21: "Object to marketing use. For direct marketing this has no exceptions: they must stop.",
  eu_gdpr_21: "Object to marketing use. For direct marketing this has no exceptions: they must stop.",
  both: "Ask for erasure and object to marketing use in the same letter.",
  pecr: "Register a preference. Makes unwanted sales contact unlawful rather than merely unwanted.",
  source_optout: "Opt out at the source. This is the feed other sites copy from.",
  voluntary: "Use their own removal tool. Not a legal right, but it works and it is quick.",
};

export default async function PrivacyPage() {
  // The permission decides who gets this page. Whose records they see is decided separately, per row,
  // by owner: see mine() in src/lib/privacy.ts. Not even another owner reads these.
  const user = await requireUser("privacy");
  await ensurePrivacyTargets();

  const identities = await db.select().from(t.privacyIdentities).where(mine(user.id))
    .orderBy(asc(t.privacyIdentities.kind), asc(t.privacyIdentities.createdAt));

  const exposures = await db.select({
    id: t.privacyExposures.id, identityId: t.privacyExposures.identityId, breachName: t.privacyExposures.breachName,
    dataClasses: t.privacyExposures.dataClasses, severity: t.privacyExposures.severity,
    xposedYear: t.privacyExposures.xposedYear, xposedRecords: t.privacyExposures.xposedRecords,
    resolved: t.privacyExposures.resolved, domain: t.privacyExposures.domain, firstSeen: t.privacyExposures.createdAt,
    source: t.privacyExposures.source,
    catalogueData: t.privacyBreaches.exposedData, catalogueDate: t.privacyBreaches.breachedDate,
    catalogueSource: t.privacyBreaches.source, catalogueDesc: t.privacyBreaches.description,
    catalogueRecords: t.privacyBreaches.exposedRecords, verified: t.privacyBreaches.verified,
    sensitive: t.privacyBreaches.sensitive,
  })
    .from(t.privacyExposures)
    .innerJoin(t.privacyIdentities, eq(t.privacyExposures.identityId, t.privacyIdentities.id))
    .leftJoin(t.privacyBreaches, eq(t.privacyExposures.breachKey, t.privacyBreaches.key))
    .where(eq(t.privacyIdentities.ownerId, user.id))
    .orderBy(sql`case ${t.privacyExposures.severity} when 'critical' then 0 when 'warning' then 1 else 2 end`, desc(t.privacyExposures.xposedYear))
    .limit(400); // one widely leaked address can be in hundreds; the worst are first

  // A check that failed must never be shown as "nothing found", so the last failure is fetched too.
  const failures = await db.select({ identityId: t.privacySweeps.identityId, at: t.privacySweeps.at, error: t.privacySweeps.error })
    .from(t.privacySweeps)
    .innerJoin(t.privacyIdentities, eq(t.privacySweeps.identityId, t.privacyIdentities.id))
    .where(and(eq(t.privacyIdentities.ownerId, user.id), eq(t.privacySweeps.ok, false)))
    .orderBy(desc(t.privacySweeps.at)).limit(30);
  const lastFailure = new Map<string, { at: Date; error: string | null }>();
  for (const f of failures) if (f.identityId && !lastFailure.has(f.identityId)) lastFailure.set(f.identityId, { at: f.at, error: f.error });

  const targets = await db.select().from(t.privacyTargets).where(eq(t.privacyTargets.active, true))
    .orderBy(desc(t.privacyTargets.rootCause), asc(t.privacyTargets.priority));

  const findings = await db.select().from(t.privacyFindings).where(eq(t.privacyFindings.ownerId, user.id))
    .orderBy(desc(t.privacyFindings.at)).limit(300);
  const latestFinding = new Map<string, typeof findings[number]>();
  for (const f of findings) if (!latestFinding.has(f.targetId)) latestFinding.set(f.targetId, f);

  const requests = await db.select().from(t.privacyRequests).where(eq(t.privacyRequests.ownerId, user.id))
    .orderBy(desc(t.privacyRequests.createdAt));
  const drafts = requests.filter((r) => r.status === "draft");
  const posted = requests.filter((r) => r.status !== "draft");
  const openFor = new Set(requests.filter((r) => ["draft", "sent", "acknowledged", "in_progress"].includes(r.status)).map((r) => r.targetId));

  const [cat] = await db.select({ n: sql<number>`count(*)::int`, at: sql<Date | null>`max(${t.privacyBreaches.fetchedAt})` }).from(t.privacyBreaches);
  const paused = await breachChecksPaused();
  const paidKey = !!(await getSecret("LEAKCHECK_API_KEY"));
  const boxes = (await myMailAccounts(user)).map((a) => ({ id: a.id, email: a.email })); // never anyone else's personal mailbox
  const canSearch = (kind: string) => (paidKey ? PAID_SEARCHABLE : FREE_SEARCHABLE).includes(kind);
  const settings = await getSettings();
  const copyTo = (settings.backup?.copyTo ?? "").trim();

  const watched = identities.filter((i) => i.kind === "email" && i.monitor);
  const neverChecked = watched.filter((i) => !i.lastCheckedAt).length;
  const unresolved = exposures.filter((e) => !e.resolved);
  const critical = unresolved.filter((e) => e.severity === "critical").length;
  const usesHibp = exposures.some((e) => e.catalogueSource === "hibp");

  return (
    <>
      <PageHead
        eyebrow="Your records only"
        title="Privacy"
        sub="Find where your personal details have been exposed, ask for them to be removed, and keep track of who actually does it."
      >
        <ActSay action={sweepNow} fields={{}} className="btn sm primary"><Search /> Check my addresses</ActSay>
        <ActSay action={refreshCatalogueNow} fields={{}} className="btn sm ghost"><RefreshCw /> Refresh breach list</ActSay>
      </PageHead>

      {paused && (
        <div className="flash err" style={{ marginBottom: 16 }}>
          Breach checking is paused until {new Date(paused.until).toLocaleTimeString("en-GB")}. {paused.reason}
        </div>
      )}

      <div className="g3" style={{ marginBottom: 16 }}>
        <div className="card">
          <div className="stat-label">Findings worth acting on</div>
          <div className="big">{unresolved.length}</div>
          <div className="faint">{critical} where something was leaked that can be used against you</div>
        </div>
        <div className="card">
          <div className="stat-label">Addresses being watched</div>
          <div className="big">{watched.length}</div>
          <div className="faint">{neverChecked > 0 ? `${neverChecked} never checked yet` : "all checked recently"}</div>
        </div>
        <div className="card">
          <div className="stat-label">Known breaches on file</div>
          <div className="big">{cat?.n ?? 0}</div>
          <div className="faint">{cat?.at ? `list refreshed ${ago(cat.at)}` : "list not downloaded yet"}</div>
        </div>
      </div>

      {/* The honest limits. This card is the difference between a useful tool and a reassuring one. */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head"><span className="h2"><ShieldAlert size={16} /> What this can and cannot do</span></div>
        <ul className="stack" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.65 }}>
          <li><b>Nothing is ever sent on its own.</b> Every letter waits for you to read it and press send.</li>
          <li><b>A leak cannot be undone.</b> Once details are out, no service on earth can call them back, whatever they charge. What helps is making the leaked details useless: change that password, turn on two step sign in, and replace a card if card details were in it.</li>
          <li><b>Nothing found means nothing in this one database.</b> The free breach check is good but partial. The reference service charges about £3.50 a month for its own per address check; add the key in Settings, Connections if you want fuller coverage.</li>
          <li><b>The open electoral register is the root of most of it in the UK.</b> It is sold to anyone, and it is where the people search sites get your name and address. Until you opt out with your council, listings you have removed will quietly come back.</li>
          <li><b>Removal is not deletion at the source.</b> A site saying it has removed you means it said so. Look for yourself afterwards and record what you find, which is what the checklist below is for.</li>
          <li>
            <b>These records are in the nightly backup as readable text</b>, in the backups folder on this computer. Identity numbers and sent letters are locked, the rest is not. Turning on FileVault matters more here than anything in this app.
            {copyTo
              ? <> You have a second computer set for backups, and the key that unlocks the locked parts is copied there with the backup, so treat that computer as holding all of this too.</>
              : <> No second computer is set for backups, so nothing leaves this machine.</>}
          </li>
        </ul>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head">
          <span className="h2">Is a password of yours already out there?</span>
          <span className="faint">The password never leaves this browser</span>
        </div>
        <p className="faint" style={{ marginTop: 0 }}>
          Type a password you actually use. Your browser works out its fingerprint and sends only the first five
          characters, so roughly eight hundred different passwords match what is asked for and nobody, here or at the
          other end, can tell which one is yours. Nothing is saved. This is the one check that tells you exactly what
          to go and change.
        </p>
        <PasswordCheck lookup={passwordRange} />
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head">
          <span className="h2">Your details</span>
          <span className="faint">{paidKey ? "Email addresses, phone numbers and usernames can be checked. The rest are here so a removal letter can name them." : "Only email addresses can be checked for free. Phone numbers and usernames need a LeakCheck key; the rest are here so a removal letter can name them."}</span>
        </div>

        <FormSay action={addIdentity} className="row wrap" style={{ gap: 12, marginBottom: 16 }}>
          <label className="field" style={{ minWidth: 170 }}>
            <span>What is it</span>
            <select className="select" name="kind" defaultValue="auto">
              <option value="auto">Work it out for me</option>
              {Object.entries(KIND_LABEL).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
          </label>
          <label className="field" style={{ minWidth: 240, flex: 1 }}>
            <span>The detail itself</span>
            <input className="input" name="value" placeholder="you@example.com, or 12 Example Street, Leeds" />
          </label>
          <label className="field" style={{ minWidth: 130 }}>
            <span>Your name for it</span>
            <input className="input" name="label" placeholder="main email" />
          </label>
          <label className="field" style={{ minWidth: 110 }}>
            <span>Postcode</span>
            <input className="input" name="postcode" placeholder="LS1 1AA" />
          </label>
          <label className="field" style={{ minWidth: 130 }}>
            <span>Lived there from</span>
            <input className="input" type="date" name="validFrom" />
          </label>
          <label className="field" style={{ minWidth: 130 }}>
            <span>Until</span>
            <input className="input" type="date" name="validTo" />
          </label>
          <button className="btn primary">Add</button>
        </FormSay>
        <p className="faint" style={{ marginTop: -8, marginBottom: 12 }}>
          Old addresses matter: they are how brokers tie records together, so adding where you used to live makes a removal request far more effective. Identity numbers are stored locked and shown only as the last four characters.
        </p>

        <details style={{ marginBottom: 16 }}>
          <summary className="linkish" style={{ cursor: "pointer" }}>Paste a whole list at once</summary>
          <FormSay action={addManyIdentities} className="stack" style={{ gap: 10, marginTop: 12 }}>
            <p className="faint" style={{ margin: 0 }}>
              One per line. Export the addresses from your password manager and paste the lot: old ones matter most,
              because they are the ones still sitting in leaks you have forgotten about. Anything that looks like an
              email address is treated as one whatever you pick below, and repeats are ignored.
            </p>
            <textarea className="textarea" name="list" rows={6} placeholder={"you@example.com\nold.address@hotmail.com\nuni.account@student.ac.uk"} required />
            <div className="row wrap" style={{ gap: 12 }}>
              <label className="field" style={{ minWidth: 220 }}>
                <span>Lines that are not obvious are a</span>
                <select className="select" name="kind" defaultValue="auto">
                  <option value="auto">Work it out for each line</option>
                  {Object.entries(KIND_LABEL).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                </select>
              </label>
              <button className="btn primary">Add them all</button>
            </div>
          </FormSay>
        </details>

        {identities.length === 0
          ? <div className="empty">Nothing added yet. Start with the email addresses you have used to sign up to things over the years, including old ones.</div>
          : (
            <table className="table">
              <thead><tr><th>Detail</th><th>What it is</th><th>Checked</th><th>Watching</th><th /></tr></thead>
              <tbody>
                {identities.map((i) => {
                  const failed = lastFailure.get(i.id);
                  const found = exposures.filter((e) => e.identityId === i.id && !e.resolved).length;
                  const showFailure = failed && (!i.lastCheckedAt || failed.at > i.lastCheckedAt);
                  return (
                    <tr key={i.id}>
                      <td>
                        <div className="mono">{i.mask ?? i.value}</div>
                        <div className="faint" style={{ fontSize: 11 }}>
                          {i.label ? `${i.label}. ` : ""}
                          {i.kind === "address" && (i.validFrom || i.validTo)
                            ? `${i.validFrom ? date(i.validFrom) : "unknown"} to ${i.validTo ? date(i.validTo) : "now"}`
                            : ""}
                          {found > 0 ? `${i.label || i.validFrom ? " · " : ""}in ${found} ${found === 1 ? "breach" : "breaches"}` : ""}
                        </div>
                        {i.leakedFields.length > 0 && (
                          <div className="faint" style={{ fontSize: 11, marginTop: 4, maxWidth: 420, lineHeight: 1.5 }}>
                            Across those leaks: <b>{tidyLeakFields(i.leakedFields).join(", ")}</b>
                            {i.leakRecords ? ` · ${i.leakRecords.toLocaleString("en-GB")} records mention this address` : ""}
                          </div>
                        )}
                      </td>
                      <td className="faint">{KIND_LABEL[i.kind] ?? i.kind}</td>
                      <td>
                        {showFailure
                          ? <span className="pill red" title={failed?.error ?? ""}>last check failed</span>
                          : i.lastCheckedAt
                            ? <span className="faint">{ago(i.lastCheckedAt)}</span>
                            : <span className="pill amber">never checked</span>}
                        {showFailure && <div className="faint" style={{ fontSize: 11, marginTop: 4 }}>{failed?.error}</div>}
                      </td>
                      <td>
                        {canSearch(i.kind)
                          ? <Act action={toggleMonitor} fields={{ id: i.id, on: i.monitor ? "0" : "1" }} className="btn sm ghost" title={i.monitor ? "Stop checking this one" : "Check this one"}>
                              {i.monitor ? <><Eye /> on</> : <><EyeOff /> off</>}
                            </Act>
                          : PAID_SEARCHABLE.includes(i.kind)
                            ? <span className="pill amber" title="The free breach databases only accept email addresses. A LeakCheck key, about $9.99 a month, adds phone numbers and usernames. Add it in Settings, Connections.">needs a paid key</span>
                            : <span className="faint" title="No breach database can be searched by this. It is here so a removal letter can name it.">used in letters</span>}
                      </td>
                      <td>
                        <div className="row" style={{ gap: 8, justifyContent: "flex-end" }}>
                          {canSearch(i.kind) && <ActSay action={checkOneNow} fields={{ id: i.id }} className="btn sm ghost" title="Check this one now"><Search /></ActSay>}
                          <ConfirmButton action={deleteIdentity} fields={{ id: i.id }} className="btn sm ghost" title="Remove from the list"
                            confirm="Remove this from your privacy list? Any breach findings for it go too. Letters already sent are kept.">
                            <Trash2 />
                          </ConfirmButton>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head">
          <span className="h2">What has been exposed</span>
          {exposures.length > 0 && <span className="faint">{unresolved.length} to deal with, {exposures.length - unresolved.length} already handled</span>}
        </div>
        {exposures.length === 0
          ? <div className="empty">
              {watched.length === 0
                ? "Add an email address above, then press Check my addresses."
                : neverChecked === watched.length
                  ? "Not checked yet. Press Check my addresses at the top, or wait for the hourly check."
                  : "Nothing found in the breach database for the addresses checked so far. That is good news, but it only covers this one database."}
            </div>
          : (
            <table className="table">
              <thead><tr><th>Breach</th><th>Address affected</th><th>What was exposed</th><th>When</th><th /></tr></thead>
              <tbody>
                {exposures.map((e) => {
                  const identity = identities.find((i) => i.id === e.identityId);
                  const what = e.dataClasses.length ? e.dataClasses : (e.catalogueData ?? []);
                  const pill = e.severity === "critical" ? "pill red" : e.severity === "warning" ? "pill amber" : "pill";
                  return (
                    <tr key={e.id} style={e.resolved ? { opacity: 0.55 } : undefined}>
                      <td>
                        <div className="row" style={{ gap: 8 }}>
                          <b>{e.breachName}</b>
                          <span className={pill}>{e.severity === "critical" ? "act on this" : e.severity === "warning" ? "worth doing" : "minor"}</span>
                        </div>
                        {e.domain && <div className="faint" style={{ fontSize: 11 }}>{e.domain}</div>}
                        <details style={{ marginTop: 6 }}>
                          <summary className="faint" style={{ cursor: "pointer", fontSize: 11 }}>everything we know</summary>
                          <div className="faint" style={{ fontSize: 11.5, lineHeight: 1.6, marginTop: 6, maxWidth: 540 }}>
                            {e.catalogueDesc && <p style={{ margin: "0 0 6px" }}>{e.catalogueDesc}</p>}
                            <div><b>Exposed:</b> {what.length ? what.join(", ") : "no source we have on file described this one"}</div>
                            {(e.catalogueRecords ?? e.xposedRecords) ? <div><b>Accounts caught up in it:</b> {(e.catalogueRecords ?? e.xposedRecords)!.toLocaleString("en-GB")}</div> : null}
                            {e.catalogueDate ? <div><b>When it happened:</b> {date(e.catalogueDate)}</div> : e.xposedYear ? <div><b>When it happened:</b> {e.xposedYear}</div> : null}
                            <div><b>Confirmed as real:</b> {e.verified ? "yes" : "not confirmed, treat with some caution"}{e.sensitive ? " · treated as sensitive" : ""}</div>
                            <div><b>Found by:</b> {SOURCE_LABEL[e.source] ?? e.source}</div>
                            <div><b>First seen here:</b> {date(e.firstSeen)}</div>
                          </div>
                        </details>
                      </td>
                      <td className="mono" style={{ fontSize: 12 }}>{identity?.mask ?? identity?.value ?? "—"}</td>
                      <td className="faint">{what.length ? what.join(", ") : "not recorded by this source"}</td>
                      <td className="faint">{e.catalogueDate ? date(e.catalogueDate) : e.xposedYear ?? "unknown"}</td>
                      <td>
                        <Act action={resolveExposure} fields={{ id: e.id, on: e.resolved ? "0" : "1" }} className="btn sm ghost"
                          title={e.resolved ? "Mark as still to do" : "I have changed that password and turned on two step sign in"}>
                          {e.resolved ? "undo" : "dealt with"}
                        </Act>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        <p className="faint" style={{ marginTop: 12, marginBottom: 0 }}>
          Breach checks use xposedornot.com.{usesHibp || (cat?.n ?? 0) > 0 ? <> Breach descriptions come from <a className="linkish" href="https://haveibeenpwned.com" target="_blank" rel="noreferrer">haveibeenpwned.com</a>, used under Creative Commons Attribution 4.0.</> : null}
        </p>
      </div>

      {(drafts.length > 0 || posted.length > 0) && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="card-head">
            <span className="h2">Your letters</span>
            <span className="row wrap" style={{ gap: 8 }}>
              <span className="faint">Nothing here sends itself.</span>
              {boxes.length > 0 && posted.length > 0 && (
                <ActSay action={huntReplies} fields={{ mailAccountId: boxes[0]!.id }} className="btn sm ghost" title="New mail is only watched in the inbox, forward of a marker. This searches for your reference codes in the folders replies get filed into.">look for missed replies</ActSay>
              )}
            </span>
          </div>

          {drafts.map((r) => (
            <div key={r.id} className="card flat" style={{ marginBottom: 12 }}>
              <div className="row wrap between" style={{ gap: 8, marginBottom: 8 }}>
                <span><b>{r.targetName}</b> <span className="pill">{r.tag}</span> <span className="faint">{r.kind === "objection" ? "objection to marketing" : r.kind === "optout" ? "opt out" : "erasure request"}</span></span>
                <div className="row" style={{ gap: 8 }}>
                  <CopyButton text={`${r.draftSubject ?? ""}\n\n${r.draftBody ?? ""}`} />
                  <ConfirmButton action={discardDraft} fields={{ id: r.id }} className="btn sm ghost" confirm="Throw this draft away?">discard</ConfirmButton>
                </div>
              </div>
              <form action={saveDraft} className="stack" style={{ gap: 8 }}>
                <input type="hidden" name="id" value={r.id} />
                <input className="input" name="subject" defaultValue={r.draftSubject ?? ""} />
                <textarea className="textarea mono" name="body" rows={16} defaultValue={r.draftBody ?? ""} style={{ fontSize: 12.5, lineHeight: 1.55 }} />
                <div className="row wrap" style={{ gap: 8 }}>
                  <button className="btn sm">Save my edits</button>
                  <span className="faint" style={{ fontSize: 11 }}>Read it first. It goes out in your name.</span>
                </div>
              </form>
              {boxes.length > 0 && (
                <FormSay action={sendFromPearl} className="row wrap" style={{ gap: 8, marginTop: 12, alignItems: "flex-end" }}>
                  <input type="hidden" name="id" value={r.id} />
                  <label className="field" style={{ minWidth: 220 }}>
                    <span>Send it from</span>
                    <select className="select" name="mailAccountId" defaultValue={boxes[0]!.id}>
                      {boxes.map((b) => <option key={b.id} value={b.id}>{b.email}</option>)}
                    </select>
                  </label>
                  <button className="btn primary">Send it now</button>
                  <span className="faint" style={{ fontSize: 11, maxWidth: 360 }}>
                    Goes out from your own mailbox, is copied to your Sent folder, and the one month starts the moment it leaves.
                  </span>
                </FormSay>
              )}
              <div className="row wrap" style={{ gap: 8, marginTop: 10 }}>
                <span className="faint" style={{ fontSize: 11 }}>Or if you sent it yourself, by their form or by post, say which and the clock starts:</span>
                <ActSay action={markSent} fields={{ id: r.id, how: "web_form" }} className="btn sm ghost">submitted their form</ActSay>
                <ActSay action={markSent} fields={{ id: r.id, how: "email" }} className="btn sm ghost">emailed it myself</ActSay>
                <ActSay action={markSent} fields={{ id: r.id, how: "post" }} className="btn sm ghost">posted it</ActSay>
              </div>
            </div>
          ))}

          {posted.length > 0 && (
            <table className="table">
              <thead><tr><th>Organisation</th><th>Sent</th><th>They must answer by</th><th>Where it stands</th></tr></thead>
              <tbody>
                {posted.map((r) => {
                  const due = r.extendedTo ?? r.dueAt;
                  const late = due ? due.getTime() < Date.now() : false;
                  return (
                    <tr key={r.id}>
                      <td><b>{r.targetName}</b> <span className="faint" style={{ fontSize: 11 }}>{r.tag}</span></td>
                      <td className="faint">{r.sentAt ? date(r.sentAt) : "—"}{r.channel === "post" ? " · by post" : r.channel === "web_form" ? " · their form" : ""}</td>
                      <td>{due ? <span className={late ? "pill red" : "pill"}>{late ? "overdue since " : ""}{date(due)}</span> : <span className="faint">—</span>}</td>
                      <td className="faint">{r.status.replace(/_/g, " ")}{r.outcome ? ` · ${r.outcome.replace(/_/g, " ")}` : ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      <div className="card">
        <div className="card-head">
          <span className="h2">Who to ask, and in what order</span>
          <span className="faint">The first few are the sources the others copy from. Doing those first is what stops listings coming back.</span>
        </div>
        <table className="table">
          <thead><tr><th>Organisation</th><th>What to do</th><th>How</th><th>Last looked</th></tr></thead>
          <tbody>
            {targets.map((g) => {
              const seen = latestFinding.get(g.id);
              return (
                <tr key={g.id}>
                  <td>
                    <div className="row" style={{ gap: 8 }}>
                      <b>{g.name}</b>
                      {g.rootCause && <span className="pill violet">do this first</span>}
                      {g.requiresId && <span className="pill amber">asks for ID</span>}
                      {g.jurisdiction === "US" && <span className="pill">US</span>}
                    </div>
                    {g.notes && <div className="faint" style={{ fontSize: 11, marginTop: 4, maxWidth: 560, lineHeight: 1.5 }}>{g.notes}</div>}
                  </td>
                  <td style={{ maxWidth: 240 }}>
                    <div className="faint">{BASIS_PLAIN[g.legalBasis] ?? g.legalBasis}</div>
                    <div className="row wrap" style={{ gap: 6, marginTop: 6 }}>
                      {openFor.has(g.id)
                        ? <span className="pill violet">letter started</span>
                        : <ActSay action={draftRequest} fields={{ targetId: g.id }} className="btn sm primary" title="Write the letter, using the details you have entered">draft a letter</ActSay>}
                    </div>
                  </td>
                  <td>
                    {g.formUrl
                      ? <a className="linkish" href={g.formUrl} target="_blank" rel="noreferrer">their form</a>
                      : g.contactEmail
                        ? <span className="mono" style={{ fontSize: 12 }}>{g.contactEmail}</span>
                        : <span className="pill amber" title="Nobody has checked this one. Look up their current privacy page before sending anything.">contact not checked</span>}
                    {g.website && !g.formUrl && <div className="faint" style={{ fontSize: 11 }}><a className="linkish" href={g.website} target="_blank" rel="noreferrer">their site</a></div>}
                    {!g.contactVerifiedAt && (
                      <div className="row wrap" style={{ gap: 6, marginTop: 6 }}>
                        <ActSay action={findContact} fields={{ targetId: g.id }} className="btn sm ghost" title="Read their website and look for the address data protection requests go to">find the address</ActSay>
                        {g.jurisdiction === "UK" && <a className="linkish" style={{ fontSize: 11 }} href={icoRegisterSearch(g.name)} target="_blank" rel="noreferrer">ICO register</a>}
                      </div>
                    )}
                    {g.contactVerifiedAt && <div className="faint" style={{ fontSize: 11 }}>checked {ago(g.contactVerifiedAt)}</div>}
                  </td>
                  <td>
                    {seen
                      ? <span className={seen.found ? "pill red" : "pill green"}>{seen.found ? "details found" : "nothing found"} {ago(seen.at)}</span>
                      : <span className="faint">not looked yet</span>}
                    <div className="row" style={{ gap: 6, marginTop: 6 }}>
                      <Act action={recordFinding} fields={{ targetId: g.id, found: "1" }} className="btn sm ghost" title="I searched and my details are there">found me</Act>
                      <Act action={recordFinding} fields={{ targetId: g.id, found: "0" }} className="btn sm ghost" title="I searched and could not find myself">clear</Act>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="faint" style={{ marginTop: 12, marginBottom: 0 }}>
          Writing and tracking the letters themselves is the next piece of work. For now this is the checklist and the record of what you found, which is what a complaint to the ICO is built from.
        </p>
      </div>
    </>
  );
}
