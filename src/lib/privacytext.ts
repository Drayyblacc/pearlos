/**
 * The pure half of the privacy module: working out dates, tidying up what you typed, and reading the
 * breach database's answers. Nothing in here touches the database or the internet, and there is
 * deliberately no "server-only" import, so any of it can be tried straight from the command line:
 *
 *   npx tsx -e 'import { plusCalendarMonths } from "./src/lib/privacytext.ts"; console.log(plusCalendarMonths(new Date("2027-01-31"), 1).toISOString())'
 *
 * That matters more here than in most places. A deadline worked out wrongly looks completely normal
 * until the day it runs out, and a reply read wrongly can make an address that is in a leak look clean.
 */

const LONDON = "Europe/London";

/** How far ahead of real time the London clock is at that moment, in milliseconds. Zero in winter, an hour in summer. */
function londonOffsetMs(at: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: LONDON, hour12: false,
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(at);
  const g = (k: string) => Number(parts.find((p) => p.type === k)!.value);
  const asIfUtc = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour") % 24, g("minute"), g("second"), at.getMilliseconds());
  return asIfUtc - at.getTime();
}

/** The calendar date it is in London at that moment. */
export function londonYmd(at: Date) {
  const off = londonOffsetMs(at);
  const shifted = new Date(at.getTime() + off);
  return { y: shifted.getUTCFullYear(), m: shifted.getUTCMonth() + 1, d: shifted.getUTCDate() };
}

/**
 * The last instant of that London day. Deadlines land at the end of a day rather than the start, so a
 * letter sent at twenty past midnight in July is not treated as a day late before anyone has woken up.
 */
export function endOfLondonDay(y: number, m: number, d: number) {
  const guess = Date.UTC(y, m - 1, d, 23, 59, 59, 999);
  return new Date(guess - londonOffsetMs(new Date(guess)));
}

/**
 * One calendar month on, the way the law counts it rather than as thirty days: the same date in the
 * next month, or that month's last day when it is shorter. So a request made on 31 January is due by
 * 28 February, and on 31 March it is due by 30 April.
 */
export function plusCalendarMonths(from: Date, months: number) {
  const { y, m, d } = londonYmd(from);
  const index = m - 1 + months;
  const ty = y + Math.floor(index / 12);
  const tm = ((index % 12) + 12) % 12; // nought based
  const lastDayOfTarget = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  return endOfLondonDay(ty, tm + 1, Math.min(d, lastDayOfTarget));
}

/**
 * The two dates that matter once a request has gone out. Both are worked out once, here, and written
 * down as fixed moments, so a computer that was switched off for a fortnight still knows exactly what
 * ran out of time while it was off. Nothing later recalculates them.
 */
export function dueDatesFor(sentAt: Date, responseDays = 30) {
  // Thirty days is the usual figure quoted, but UK and EU law says one calendar month, so that is what
  // is used unless a particular organisation is recorded as having longer.
  const dueAt = responseDays === 30 ? plusCalendarMonths(sentAt, 1) : new Date(sentAt.getTime() + responseDays * 864e5);
  return { dueAt, escalateAt: new Date(dueAt.getTime() + 7 * 864e5) }; // a week's grace before suggesting the regulator
}

/** A short code for the subject line, so a reply from a help desk that strips the usual headers can still be matched up. */
export function requestTag(seed = Math.random()) {
  const alphabet = "ACDEFGHJKLMNPQRTUVWXY349"; // no letters or numbers that are easily misread
  let out = "";
  let n = Math.floor(seed * 0xfffff);
  for (let i = 0; i < 4; i++) { out += alphabet[n % alphabet.length]; n = Math.floor(n / alphabet.length); }
  return `PRV-${out}`;
}

/** Tidied up for comparing: this is what spots the same address typed twice and matches it against findings. */
export function normaliseIdentity(kind: string, value: string) {
  const v = value.trim();
  if (kind === "email" || kind === "username") return v.toLowerCase();
  if (kind === "phone") return v.replace(/[^\d+]/g, "").replace(/^00/, "+");
  if (kind === "address") return v.toLowerCase().replace(/\s+/g, " ").replace(/[.,]/g, "").trim();
  if (kind === "nino" || kind === "passport" || kind === "driving_licence") return v.toUpperCase().replace(/\s+/g, "");
  return v.toLowerCase().replace(/\s+/g, " ");
}

/** What is shown on screen in place of a value that is kept encrypted. */
export function maskOf(value: string) {
  const v = value.replace(/\s+/g, "");
  return v.length <= 4 ? "••••" : `••••${v.slice(-4)}`;
}

/** The kinds that are never searched or matched, so they are encrypted and only unlocked when a letter is written. */
export const SECRET_KINDS = ["nino", "passport", "driving_licence"];

/**
 * How much a finding should worry you. Leaked passwords and identity or financial details come first,
 * because those are the ones someone can use against you rather than merely know about you.
 */
export function severityFor(dataClasses: string[], passwordRisk?: string | null) {
  const all = dataClasses.join(" ").toLowerCase();
  const bad = /password|credit card|bank|financial|social security|passport|government|national insurance|security question|credentials/.test(all);
  if (bad || passwordRisk === "plaintext" || passwordRisk === "easytocrack") return "critical";
  if (/phone|address|date of birth|dob|physical|geographic|employer|income|partial/.test(all)) return "warning";
  return "info";
}

/** A reading of one breach, in the shape the exposures table wants, whichever source it came from. */
export type ReadExposure = {
  breachName: string;
  breachKey: string;
  dataClasses: string[];
  passwordRisk: string | null;
  xposedYear: number | null;
  xposedRecords: number | null;
  industry: string | null;
  domain: string | null;
  severity: string;
  source?: string; // which service told us, so the page can say where a finding came from
};

const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const asText = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);
const asInt = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(/[^\d]/g, "")) : NaN;
  return Number.isFinite(n) && n !== 0 ? Math.round(n) : null;
};
export const breachKeyOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "");

/**
 * The quick answer: just the names of the breaches an address turned up in.
 *
 * Reading this one wrongly is the likeliest serious bug in the whole module. When an address is not in
 * any known leak the answer is an error shaped object, not an empty list, so "nothing found" and
 * "something went wrong" look alike unless they are told apart deliberately. Here, an answer that
 * parses at all counts as a clean result; only a refusal to answer counts as a failure.
 */
export function parseCheckEmail(json: unknown): { names: string[]; clean: boolean } {
  const o = asRecord(json);
  if (asText(o.Error)) return { names: [], clean: true }; // "Not found" means you are not in their database
  const nested = asArray(o.breaches).flatMap((row) => asArray(row));
  const names = nested.map((n) => asText(n)).filter((n): n is string => !!n);
  return { names, clean: names.length === 0 };
}

/** The fuller answer: what each breach actually exposed. Costs a second call, so it is only asked for when the quick answer found something. */
export function parseBreachAnalytics(json: unknown): ReadExposure[] {
  const details = asArray(asRecord(asRecord(json).ExposedBreaches).breaches_details);
  return details.flatMap((raw) => {
    const b = asRecord(raw);
    const name = asText(b.breach);
    if (!name) return [];
    // the categories arrive as one string with semicolons between them, for example
    // "Usernames;Email addresses;Passwords"
    const dataClasses = (asText(b.xposed_data) ?? "").split(";").map((s) => s.trim()).filter(Boolean);
    const passwordRisk = asText(b.password_risk);
    return [{
      breachName: name,
      breachKey: breachKeyOf(name),
      dataClasses,
      passwordRisk,
      xposedYear: asInt(b.xposed_date),
      xposedRecords: asInt(b.xposed_records),
      industry: asText(b.industry),
      domain: asText(b.domain),
      severity: severityFor(dataClasses, passwordRisk),
      source: "xon_analytics",
    }];
  });
}

/**
 * The same breach can be named twice in a single answer, because the quick check and the fuller one
 * overlap and because some breaches are listed under more than one entry. Writing both in one go is
 * refused outright by the database: one statement may not update the same row twice. So the list is
 * reduced to one entry per breach first, keeping whichever entry says the most.
 */
export function dedupeExposures(found: ReadExposure[]): ReadExposure[] {
  const byName = new Map<string, ReadExposure>();
  for (const f of found) {
    const key = f.breachName.trim().toLowerCase();
    if (!key) continue;
    const seen = byName.get(key);
    if (!seen || f.dataClasses.length > seen.dataClasses.length) byName.set(key, f);
  }
  return [...byName.values()];
}

/** One row of the public breach list, kept locally so findings can be explained without asking about your addresses again. */
export type ReadCatalogue = {
  key: string; name: string; domain: string | null; industry: string | null; description: string | null;
  breachedDate: Date | null; exposedRecords: number | null; exposedData: string[];
  passwordRisk: string | null; verified: boolean; sensitive: boolean; source: string;
};

/** The breach list as this source publishes it. */
export function parseXonCatalogue(json: unknown): ReadCatalogue[] {
  return asArray(asRecord(json).exposedBreaches).flatMap((raw) => {
    const b = asRecord(raw);
    const name = asText(b.breachID);
    if (!name) return [];
    const when = asText(b.breachedDate);
    return [{
      key: breachKeyOf(name),
      name,
      domain: asText(b.domain),
      industry: asText(b.industry),
      description: asText(b.exposureDescription),
      breachedDate: when ? new Date(when) : null,
      exposedRecords: asInt(b.exposedRecords),
      exposedData: asArray(b.exposedData).map((d) => asText(d)).filter((d): d is string => !!d),
      passwordRisk: asText(b.passwordRisk),
      verified: b.verified === true,
      sensitive: b.sensitive === true,
      source: "xon",
    }];
  });
}

/**
 * The same list from Have I Been Pwned, which needs no key for the list itself and gives fuller
 * descriptions. Its breach data is published under Creative Commons Attribution 4.0, so wherever one
 * of these rows is shown the page has to credit haveibeenpwned.com. That is a condition of using it,
 * not a courtesy.
 */
export function parseHibpCatalogue(json: unknown): ReadCatalogue[] {
  return asArray(json).flatMap((raw) => {
    const b = asRecord(raw);
    const name = asText(b.Name) ?? asText(b.Title);
    if (!name) return [];
    const when = asText(b.BreachDate);
    return [{
      key: breachKeyOf(name),
      name: asText(b.Title) ?? name,
      domain: asText(b.Domain),
      industry: null,
      description: (asText(b.Description) ?? "").replace(/<[^>]+>/g, "") || null, // the description arrives as html
      breachedDate: when ? new Date(when) : null,
      exposedRecords: asInt(b.PwnCount),
      exposedData: asArray(b.DataClasses).map((d) => asText(d)).filter((d): d is string => !!d),
      passwordRisk: null,
      verified: b.IsVerified === true,
      sensitive: b.IsSensitive === true,
      source: "hibp",
    }];
  });
}

/** Have I Been Pwned's per address answer, which needs a paid key. Shaped like the quick answer above once read. */
export function parseHibpAccount(json: unknown): ReadExposure[] {
  return asArray(json).flatMap((raw) => {
    const b = asRecord(raw);
    const name = asText(b.Name) ?? asText(b.Title);
    if (!name) return [];
    const dataClasses = asArray(b.DataClasses).map((d) => asText(d)).filter((d): d is string => !!d);
    const when = asText(b.BreachDate);
    return [{
      breachName: asText(b.Title) ?? name,
      breachKey: breachKeyOf(name),
      dataClasses,
      passwordRisk: null,
      xposedYear: when ? new Date(when).getUTCFullYear() : null,
      xposedRecords: asInt(b.PwnCount),
      industry: null,
      domain: asText(b.Domain),
      severity: severityFor(dataClasses, null),
      source: "hibp",
    }];
  });
}

/** What one free source says about an address: far more breaches than the other, but less about each one. */
export type ReadLeakCheck = { clean: boolean; found: number; fields: string[]; sources: ReadExposure[] };

/**
 * Reads the second free source. It names many more breaches than the first, each with a month, but it
 * only lists the kinds of detail across all of them together rather than per breach. So the breach
 * names are recorded honestly with nothing attached, and the overall list of detail kinds is kept
 * against the address itself. Where a breach happens to be in the public list we already downloaded,
 * the detail is filled in from there instead of guessed.
 *
 * As with the other source, "not found" is an answer, not a failure: it arrives as success:false with
 * HTTP 200, so the body has to be read rather than the status trusted.
 */
export function parseLeakCheck(json: unknown): ReadLeakCheck {
  const o = asRecord(json);
  const fields = asArray(o.fields).map((f) => asText(f)).filter((f): f is string => !!f);
  const sources = asArray(o.sources).flatMap((raw) => {
    const s = asRecord(raw);
    const name = asText(s.name);
    if (!name) return [];
    const when = asText(s.date); // "2020-06"
    const year = when && /^\d{4}/.test(when) ? Number(when.slice(0, 4)) : null;
    return [{
      breachName: name, breachKey: breachKeyOf(name), dataClasses: [], passwordRisk: null,
      xposedYear: year, xposedRecords: null, industry: null, domain: null, severity: "warning",
      source: "leakcheck",
    }];
  });
  if (o.success !== true) return { clean: true, found: 0, fields: [], sources: [] };
  return { clean: sources.length === 0, found: asInt(o.found) ?? 0, fields, sources };
}

/** Turns that source's short field names into the words the rest of the page uses. */
export function tidyLeakFields(fields: string[]) {
  const names: Record<string, string> = {
    password: "Passwords", username: "Usernames", email: "Email addresses", phone: "Phone numbers",
    address: "Physical addresses", zip: "Postcodes", city: "Cities", state: "Regions", country: "Countries",
    dob: "Dates of birth", ssn: "Social security numbers", name: "Names", first_name: "Names",
    last_name: "Names", middle_name: "Names", profile_name: "Usernames", gender: "Genders",
    ip: "IP addresses", ip1: "IP addresses", ip2: "IP addresses", company_name: "Employers",
    id: "Account IDs", origin: "Sources",
  };
  return [...new Set(fields.map((f) => names[f] ?? f.replace(/_/g, " ")))].sort();
}

/* ---------------- the letters ---------------- */

export type LetterDetails = {
  targetName: string;
  legalBasis: string;
  tag: string;
  fullName: string;
  otherNames: string[];
  emails: string[];
  phones: string[];
  addresses: { line: string; from?: string | null; to?: string | null }[];
  dob?: string | null;
  today: string;
};

const list = (items: string[]) => items.filter(Boolean).join(", ");

/** The identifying block every letter needs: enough for them to find you, and nothing they do not need. */
function whoAmI(d: LetterDetails) {
  const rows: string[] = [`  Full name:        ${d.fullName || "[your full name]"}`];
  if (d.otherNames.length) rows.push(`  Former names:     ${list(d.otherNames)}`);
  if (d.dob) rows.push(`  Date of birth:    ${d.dob}`);
  if (d.emails.length) rows.push(`  Email addresses:  ${list(d.emails)}`);
  if (d.phones.length) rows.push(`  Phone numbers:    ${list(d.phones)}`);
  const current = d.addresses.filter((a) => !a.to);
  const past = d.addresses.filter((a) => a.to);
  if (current.length) rows.push(`  Current address:  ${current.map((a) => a.line).join(" / ")}`);
  for (const a of past) rows.push(`  Former address:   ${a.line}${a.from || a.to ? ` (${a.from ?? "unknown"} to ${a.to ?? "unknown"})` : ""}`);
  return rows.join("\n");
}

const CLOSING = (d: LetterDetails) => `You must respond within one calendar month of receiving this. No fee is
payable. If I do not receive an adequate response I will complain to the
Information Commissioner's Office.

Please quote ${d.tag} in your reply.

Yours faithfully,
${d.fullName || "[your full name]"}
${d.today}`;

/**
 * Writes the letter for one organisation, citing the right law for what they do.
 *
 * The wording is deliberately plain and firm, and it asks for the two things people usually forget:
 * confirmation that everyone the data was passed on to has been told as well, and that a partial
 * refusal is explained part by part rather than used to refuse the lot. A refusal can be perfectly
 * lawful, so the letter asks them to say which part and on what ground, which is what makes a
 * complaint possible later if the answer is thin.
 */
export function draftLetter(d: LetterDetails): { subject: string; body: string } {
  const who = whoAmI(d);
  const erasure = `I am exercising my right to erasure under Article 17 of the UK GDPR. I am
the data subject and I am asking you to erase all personal data you hold
about me.

To find my records:
${who}

Please also confirm, as required by Article 19, that you have informed every
recipient to whom my personal data has been disclosed, and tell me who those
recipients are.

If you consider any part of this data exempt from erasure, say which part and
the specific lawful ground you rely on, rather than refusing the request as a
whole.`;

  const objection = `I object under Article 21 of the UK GDPR to the processing of my personal
data for direct marketing purposes, and to any profiling related to it. For
direct marketing this right has no exceptions, so please stop that processing
and confirm that you have done so.

My details:
${who}

Please also tell me which organisations you have supplied my data to for
marketing purposes, and confirm that you have informed them of this objection.`;

  switch (d.legalBasis) {
    case "uk_gdpr_21":
    case "eu_gdpr_21":
      return {
        subject: `Objection to direct marketing — UK GDPR Article 21 — ${d.fullName || "[your name]"} — ${d.tag}`,
        body: `Dear Data Protection Officer,\n\n${objection}\n\nI understand that information held for credit referencing is treated\ndifferently, and I am not asking you to alter my credit file. This objection\nconcerns marketing and profiling only.\n\n${CLOSING(d)}`,
      };
    case "both":
      return {
        subject: `Erasure request and marketing objection — UK GDPR Articles 17 and 21 — ${d.fullName || "[your name]"} — ${d.tag}`,
        body: `Dear Data Protection Officer,\n\n${erasure}\n\nSeparately, and whatever your answer on erasure, ${objection.charAt(0).toLowerCase()}${objection.slice(1)}\n\n${CLOSING(d)}`,
      };
    case "pecr":
      return {
        subject: `Registration of preference — ${d.fullName || "[your name]"} — ${d.tag}`,
        body: `Dear Sir or Madam,\n\nPlease register the details below with your preference service so that I no\nlonger receive unsolicited marketing.\n\n${who}\n\n${CLOSING(d)}`,
      };
    case "source_optout":
      return {
        subject: `Opt out request — ${d.targetName} — ${d.fullName || "[your name]"} — ${d.tag}`,
        body: `Dear Sir or Madam,\n\nPlease remove my details from the publicly available version of your records,\nand confirm when this has been done and when it takes effect.\n\n${who}\n\nI understand this does not affect the non public version of the record, and\nI am not asking you to alter that.\n\n${CLOSING(d)}`,
      };
    default:
      return {
        subject: `Request for erasure of personal data — UK GDPR Article 17 — ${d.fullName || "[your name]"} — ${d.tag}`,
        body: `Dear Data Protection Officer,\n\n${erasure}\n\n${CLOSING(d)}`,
      };
  }
}

/** A direct link into the regulator's own register, so the right contact can be looked up by name. */
export function icoRegisterSearch(name: string) {
  return `https://ico.org.uk/ESDWebPages/Search?SearchOption=0&Name=${encodeURIComponent(name)}`;
}

/** Addresses on a privacy page that are plausibly the route for a data protection request, best first. */
export function pickPrivacyContact(pageText: string, domain?: string | null) {
  const found = [...new Set((pageText.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? []).map((e) => e.toLowerCase()))]
    .filter((e) => !/\.(png|jpe?g|gif|svg|webp|css|js)$/.test(e) && !/^(example|test|no-?reply|donotreply)@/.test(e));
  const rank = (e: string) => {
    const local = e.split("@")[0] ?? "";
    const onSite = domain ? (e.endsWith(`@${domain.replace(/^www\./, "")}`) ? 0 : 20) : 0;
    if (/^(dpo|dataprotectionofficer)$/.test(local)) return onSite + 0;
    if (/data[._-]?protection/.test(local)) return onSite + 1;
    if (/^privacy/.test(local)) return onSite + 2;
    if (/^(compliance|legal)$/.test(local)) return onSite + 3;
    if (/^(gdpr|subjectaccess|sar)/.test(local)) return onSite + 4;
    if (/^(info|contact|hello|support|help)$/.test(local)) return onSite + 9;
    return onSite + 7;
  };
  const sorted = found.sort((a, b) => rank(a) - rank(b));
  const best = sorted[0];
  // an ordinary support address is a guess, not a finding, so it is offered rather than saved
  return { best: best && rank(best) < 9 ? best : null, candidates: sorted.slice(0, 6) };
}

/** A postcode the way it is written, not the way it is stored for matching: LS11AA becomes LS1 1AA. */
export function ukPostcode(raw: string | null | undefined) {
  const v = (raw ?? "").toUpperCase().replace(/\s+/g, "");
  return v.length >= 5 ? `${v.slice(0, -3)} ${v.slice(-3)}` : v;
}

/**
 * A stored date written as the calendar day it is in London.
 *
 * Going through UTC would be wrong for half the year: a date entered as 1 June is kept as midnight
 * London, which is 23:00 on 31 May in UTC, so the letter would say the wrong day. A date that is a
 * day out in a legal letter is the sort of small wrongness that gets a request argued with.
 */
export function londonDate(d: Date | null | undefined) {
  if (!d) return null;
  const { y, m, d: day } = londonYmd(d);
  return `${y}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const UK_POSTCODE = /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i;
const STREETY = /\b(street|st|road|rd|lane|ln|avenue|ave|close|drive|way|court|place|terrace|crescent|grove|gardens?|flat|apartment|house)\b/i;

/**
 * Works out what you just typed, so the dropdown is a correction rather than a chore.
 *
 * Nobody wants to classify their own address before they are allowed to type it. The order matters:
 * an identity number is checked before a name, because QQ123456C would otherwise read as a word.
 */
export function detectKind(raw: string, hasPostcode = false): string {
  const v = raw.trim();
  if (!v) return "address"; // only a postcode was filled in
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) return "email";
  const bare = v.replace(/\s/g, "");
  if (/^[A-Z]{2}\d{6}[A-D]$/i.test(bare)) return "nino";
  // a date has to be tested before a phone number: 01/01/1990 is eight digits, and would otherwise
  // be read as a phone number before the date check ever ran
  if (/^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$/.test(v)) return "dob";
  const digits = v.replace(/\D/g, "");
  if (/^\+?[\d\s().-]+$/.test(v) && digits.length >= 7 && digits.length <= 15) return "phone";
  if (UK_POSTCODE.test(v)) return "address";
  if (hasPostcode || /^\d+[a-z]?[\s,]/i.test(v) || STREETY.test(v)) return "address";
  if (/^[a-z][a-z'’-]+(\s+[a-z][a-z'’.-]+){1,3}$/i.test(v)) return "name";
  return "username";
}

/**
 * What a reply actually says, so a request is not left sitting at "sent" for ever.
 *
 * The order matters and is not obvious. "We do not hold any data about you" is a good outcome, not a
 * refusal, so it is tested before the refusal words. A demand for identity documents is tested first
 * of all, because those replies usually also contain polite acknowledgement wording and would
 * otherwise be filed as simply acknowledged, leaving you waiting on a ball that is in your court.
 */
export function readReplyIntent(subject: string, body: string): string {
  const s = `${subject}\n${body}`.toLowerCase();
  if (/proof of (your )?(identity|address)|verify your identity|photo ?id\b|copy of your (passport|driving licence|driver's licence)|identity document/.test(s)) return "needs_id";
  if (/(have|has) been (removed|erased|deleted|suppressed)|now been (removed|erased|deleted)|we have (removed|erased|deleted)|your (record|details|data|listing)s? (is|are|has|have) (now )?(removed|erased|deleted|gone)|request (has been )?complet/.test(s)) return "complete";
  if (/no record|do not hold any|hold no (personal )?(data|information)|could not find (any )?(record|match)|not (on|in) our (database|records)/.test(s)) return "no_record";
  if (/unable to comply|cannot comply|we will not|decline|refus|exempt from|not obliged|legitimate interest.{0,40}(overrid|outweigh)|lawful (basis|ground) (to|for) (retain|continue)/.test(s)) return "refused";
  if (/received your (request|email)|acknowledge receipt|acknowledging your|has been logged|reference (number|code)|we are looking into|within one month|30 days/.test(s)) return "acknowledged";
  return "unknown";
}

/** The status a request moves to when a reply is read that way. */
export function statusForIntent(intent: string) {
  if (intent === "complete") return { status: "complete", outcome: "removed" };
  if (intent === "no_record") return { status: "complete", outcome: "no_record" };
  if (intent === "refused") return { status: "refused", outcome: "refused" };
  if (intent === "needs_id") return { status: "in_progress", outcome: "needs_id" };
  if (intent === "acknowledged") return { status: "acknowledged", outcome: null };
  return { status: "in_progress", outcome: null };
}
