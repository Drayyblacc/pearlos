import { describe, expect, it } from "vitest";
import {
  dedupeExposures, detectKind, draftLetter, dueDatesFor, endOfLondonDay, londonDate, pickPrivacyContact, ukPostcode, londonYmd, maskOf, normaliseIdentity, parseBreachAnalytics,
  parseCheckEmail, parseHibpAccount, readReplyIntent, statusForIntent, parseLeakCheck, tidyLeakFields, parseHibpCatalogue, parseXonCatalogue, plusCalendarMonths,
  requestTag, severityFor,
} from "./privacytext";

/**
 * These are the two places in the privacy module where a wrong answer is invisible until it costs
 * something: the date a request runs out of time, and reading what the breach database said. Both are
 * pure, so they are cheap to pin down here.
 */

describe("one calendar month, the way the law counts it", () => {
  const month = (iso: string) => plusCalendarMonths(new Date(iso), 1).toISOString();

  it("keeps the same date in the following month", () => {
    expect(month("2026-12-15T10:00:00Z")).toBe("2027-01-15T23:59:59.999Z");
  });

  it("falls back to the last day when the next month is shorter", () => {
    // 31 January plus one month is 28 February, not 3 March
    expect(month("2027-01-31T10:00:00Z")).toBe("2027-02-28T23:59:59.999Z");
    expect(month("2027-08-31T10:00:00Z")).toBe("2027-09-30T22:59:59.999Z");
  });

  it("knows about leap years", () => {
    expect(month("2028-01-31T10:00:00Z")).toBe("2028-02-29T23:59:59.999Z");
  });

  it("lands at midnight London time, not midnight UTC, in summer", () => {
    // the end of 30 April in British Summer Time is 22:59:59.999 the same day in UTC
    expect(month("2027-03-31T10:00:00Z")).toBe("2027-04-30T22:59:59.999Z");
    // and in winter the two agree
    expect(month("2027-11-15T10:00:00Z")).toBe("2027-12-15T23:59:59.999Z");
  });

  it("is not thirty days", () => {
    const sent = new Date("2027-01-31T09:00:00Z");
    const thirtyDays = new Date(sent.getTime() + 30 * 864e5);
    expect(plusCalendarMonths(sent, 1).getTime()).toBeLessThan(thirtyDays.getTime());
  });

  it("counts the day in London, so late evening in summer is still that day", () => {
    // 23:30 UTC on 30 June is already 1 July in London
    expect(londonYmd(new Date("2027-06-30T23:30:00Z"))).toEqual({ y: 2027, m: 7, d: 1 });
    expect(londonYmd(new Date("2027-12-30T23:30:00Z"))).toEqual({ y: 2027, m: 12, d: 30 });
  });

  it("puts the end of a winter day at midnight UTC", () => {
    expect(endOfLondonDay(2027, 1, 5).toISOString()).toBe("2027-01-05T23:59:59.999Z");
  });
});

describe("the dates written down when a request goes out", () => {
  it("allows a week of grace before suggesting the regulator", () => {
    const { dueAt, escalateAt } = dueDatesFor(new Date("2026-12-01T09:00:00Z"));
    expect((escalateAt.getTime() - dueAt.getTime()) / 864e5).toBe(7);
  });

  it("honours a longer period when one organisation is recorded as having it", () => {
    const { dueAt } = dueDatesFor(new Date("2026-12-01T09:00:00Z"), 45);
    expect(Math.round((dueAt.getTime() - new Date("2026-12-01T09:00:00Z").getTime()) / 864e5)).toBe(45);
  });
});

describe("reading the quick breach check", () => {
  it("treats the not found answer as clean, not as a failure", () => {
    // This is the bug that would matter most: the free service answers with an error shaped object
    // when an address is NOT in a leak, so a careless reading shows every clean address as broken.
    expect(parseCheckEmail({ Error: "Not found", email: null })).toEqual({ names: [], clean: true });
  });

  it("flattens the nested list of breach names", () => {
    const read = parseCheckEmail({ breaches: [["Tesco", "LinkedIn", "Dropbox"]], email: "x@y.z", status: "success" });
    expect(read.names).toEqual(["Tesco", "LinkedIn", "Dropbox"]);
    expect(read.clean).toBe(false);
  });

  it("does not fall over on an answer it has never seen", () => {
    expect(parseCheckEmail(null)).toEqual({ names: [], clean: true });
    expect(parseCheckEmail({ breaches: [[null, "", "Real"]] }).names).toEqual(["Real"]);
  });
});

describe("reading the fuller breach details", () => {
  const sample = {
    ExposedBreaches: {
      breaches_details: [{
        breach: "LinkedIn", domain: "linkedin.com", industry: "Social",
        xposed_data: "Usernames;Email addresses;Passwords", xposed_date: "2012",
        xposed_records: 164611595, password_risk: "easytocrack",
      }],
    },
  };

  it("splits the exposed categories on semicolons", () => {
    expect(parseBreachAnalytics(sample)[0]!.dataClasses).toEqual(["Usernames", "Email addresses", "Passwords"]);
  });

  it("keeps the year and the size", () => {
    const one = parseBreachAnalytics(sample)[0]!;
    expect(one.xposedYear).toBe(2012);
    expect(one.xposedRecords).toBe(164611595);
    expect(one.breachKey).toBe("linkedin");
  });

  it("returns nothing rather than throwing when the shape is wrong", () => {
    expect(parseBreachAnalytics({})).toEqual([]);
    expect(parseBreachAnalytics({ ExposedBreaches: { breaches_details: [{ nope: 1 }] } })).toEqual([]);
  });
});

describe("reading the public breach lists", () => {
  it("reads the free list", () => {
    const rows = parseXonCatalogue({ exposedBreaches: [{ breachID: "Adobe", breachedDate: "2013-10-04T00:00:00+00:00", exposedData: ["Email addresses", "Passwords"], exposedRecords: 152445165, verified: true, sensitive: false }] });
    expect(rows[0]!.key).toBe("adobe");
    expect(rows[0]!.exposedData).toContain("Passwords");
    expect(rows[0]!.breachedDate?.getUTCFullYear()).toBe(2013);
  });

  it("reads the reference list and strips the html out of the description", () => {
    const rows = parseHibpCatalogue([{ Name: "Adobe", Title: "Adobe", Domain: "adobe.com", BreachDate: "2013-10-04", PwnCount: 152445165, DataClasses: ["Email addresses", "Passwords"], Description: "In <a href=\"x\">October 2013</a> Adobe", IsVerified: true, IsSensitive: false }]);
    expect(rows[0]!.description).toBe("In October 2013 Adobe");
    expect(rows[0]!.source).toBe("hibp");
  });

  it("reads the paid per address answer", () => {
    const rows = parseHibpAccount([{ Name: "Dropbox", Title: "Dropbox", BreachDate: "2012-07-01", DataClasses: ["Email addresses", "Passwords"], PwnCount: 68648009 }]);
    expect(rows[0]!.xposedYear).toBe(2012);
    expect(rows[0]!.severity).toBe("critical");
  });
});

describe("how much a finding should worry you", () => {
  it("puts leaked passwords and identity details first", () => {
    expect(severityFor(["Email addresses", "Passwords"])).toBe("critical");
    expect(severityFor(["Names"], "plaintext")).toBe("critical");
    expect(severityFor(["Credit cards"])).toBe("critical");
  });

  it("treats contact and personal details as worth doing", () => {
    expect(severityFor(["Physical addresses"])).toBe("warning");
    expect(severityFor(["Phone numbers", "Dates of birth"])).toBe("warning");
  });

  it("treats a name alone as minor", () => {
    expect(severityFor(["Names"])).toBe("info");
    expect(severityFor([])).toBe("info");
  });
});

describe("tidying up what was typed", () => {
  it("lower cases email addresses so the same one is not added twice", () => {
    expect(normaliseIdentity("email", "  Me@Example.COM ")).toBe("me@example.com");
  });

  it("turns a phone number into one comparable form", () => {
    expect(normaliseIdentity("phone", " 00 44 7700 900 123 ")).toBe("+447700900123");
    expect(normaliseIdentity("phone", "(07700) 900-123")).toBe("07700900123");
  });

  it("flattens punctuation and spacing in an address", () => {
    expect(normaliseIdentity("address", "12  Example Street,  Leeds.")).toBe("12 example street leeds");
  });

  it("strips spaces out of identity numbers", () => {
    expect(normaliseIdentity("nino", "qq 12 34 56 c")).toBe("QQ123456C");
  });
});

describe("what is shown in place of a locked value", () => {
  it("shows only the last four characters", () => {
    expect(maskOf("QQ123456C")).toBe("••••456C");
  });

  it("shows nothing at all when there is too little to hide", () => {
    expect(maskOf("abc")).toBe("••••");
  });
});

describe("the code in the subject line", () => {
  it("is short, prefixed and free of easily misread characters", () => {
    for (const seed of [0, 0.12, 0.5, 0.99]) {
      const tag = requestTag(seed);
      expect(tag).toMatch(/^PRV-[ACDEFGHJKLMNPQRTUVWXY349]{4}$/);
    }
  });
});

describe("the same breach named twice in one answer", () => {
  const one = (breachName: string, dataClasses: string[]) => ({
    breachName, breachKey: breachName.toLowerCase(), dataClasses, passwordRisk: null,
    xposedYear: null, xposedRecords: null, industry: null, domain: null, severity: "info",
  });

  it("collapses to one entry per breach", () => {
    // The database refuses a single statement that would update the same row twice, so a repeated
    // name has to be removed before writing. A real answer for a widely leaked address contained
    // over two hundred entries with repeats among them, and it brought the page down.
    expect(dedupeExposures([one("LinkedIn", []), one("LinkedIn", []), one("Adobe", [])]).length).toBe(2);
  });

  it("keeps whichever copy says the most", () => {
    const kept = dedupeExposures([one("LinkedIn", []), one("LinkedIn", ["Passwords", "Email addresses"])]);
    expect(kept.length).toBe(1);
    expect(kept[0]!.dataClasses).toEqual(["Passwords", "Email addresses"]);
  });

  it("treats a difference in capitals or spacing as the same breach", () => {
    expect(dedupeExposures([one("LinkedIn", []), one(" linkedin ", [])]).length).toBe(1);
  });

  it("drops an entry with no name rather than writing a blank row", () => {
    expect(dedupeExposures([one("", []), one("Adobe", [])]).length).toBe(1);
  });
});

describe("reading the second free source", () => {
  const real = {
    success: true, found: 1715,
    fields: ["zip", "password", "dob", "ssn", "first_name"],
    sources: [{ name: "Swvl.com", date: "2020-06" }, { name: "Animoto.com", date: "2018-07" }],
  };

  it("takes the breach names and their years", () => {
    const read = parseLeakCheck(real);
    expect(read.sources.length).toBe(2);
    expect(read.sources[0]!.breachName).toBe("Swvl.com");
    expect(read.sources[0]!.xposedYear).toBe(2020);
    expect(read.found).toBe(1715);
  });

  it("does not pretend to know which breach each kind of detail came from", () => {
    // this source lists the kinds across every breach at once, so attaching them per breach would be
    // an invention: each breach is recorded with nothing attached and enriched later where known
    expect(parseLeakCheck(real).sources.every((s) => s.dataClasses.length === 0)).toBe(true);
    expect(parseLeakCheck(real).fields).toContain("ssn");
  });

  it("treats not found as clean, not as a failure", () => {
    expect(parseLeakCheck({ success: false, error: "Not found" })).toEqual({ clean: true, found: 0, fields: [], sources: [] });
  });

  it("turns short field names into readable ones, without repeats", () => {
    expect(tidyLeakFields(["password", "first_name", "last_name", "dob"])).toEqual(["Dates of birth", "Names", "Passwords"]);
  });
});

describe("the letters", () => {
  const base = {
    targetName: "192.com", tag: "PRV-AC34", fullName: "Jane Smith", otherNames: ["Jane Brown"],
    emails: ["jane@example.com", "old@example.net"], phones: ["+447700900123"],
    addresses: [
      { line: "12 Example Street, Leeds LS1 1AA", from: null, to: null },
      { line: "4 Old Road, Hull HU1 1AA", from: "2016-01-01", to: "2019-06-01" },
    ],
    dob: "1 January 1990", today: "1 December 2026",
  };

  it("cites the erasure article and asks about onward recipients", () => {
    const { subject, body } = draftLetter({ ...base, legalBasis: "uk_gdpr_17" });
    expect(subject).toContain("Article 17");
    expect(body).toContain("Article 17");
    expect(body).toContain("Article 19"); // who else did you give it to
    expect(body).toContain("one calendar month");
    expect(body).toContain("Information Commissioner");
  });

  it("carries the reference code so a reply can be matched up", () => {
    const { subject, body } = draftLetter({ ...base, legalBasis: "uk_gdpr_17" });
    expect(subject).toContain("PRV-AC34");
    expect(body).toContain("PRV-AC34");
  });

  it("lists every identifier, including former names and old addresses", () => {
    const { body } = draftLetter({ ...base, legalBasis: "uk_gdpr_17" });
    expect(body).toContain("jane@example.com");
    expect(body).toContain("old@example.net");
    expect(body).toContain("Jane Brown");
    expect(body).toContain("4 Old Road, Hull HU1 1AA");
    expect(body).toContain("2016-01-01 to 2019-06-01");
  });

  it("leaves out lines for details that were never entered", () => {
    const { body } = draftLetter({ ...base, legalBasis: "uk_gdpr_17", phones: [], dob: null, otherNames: [] });
    expect(body).not.toContain("Phone numbers:");
    expect(body).not.toContain("Date of birth:");
    expect(body).not.toContain("Former names:");
  });

  it("writes an objection, not an erasure request, for a credit reference marketing arm", () => {
    const { subject, body } = draftLetter({ ...base, targetName: "Experian Marketing Services", legalBasis: "uk_gdpr_21" });
    expect(subject).toContain("Article 21");
    expect(body).toContain("has no exceptions");
    // asking a credit agency to erase the credit file invites a lawful refusal, so the letter says so
    expect(body).toContain("not asking you to alter my credit file");
    expect(body).not.toContain("Article 17");
  });

  it("asks for both at once where both apply", () => {
    const { body } = draftLetter({ ...base, legalBasis: "both" });
    expect(body).toContain("Article 17");
    expect(body).toContain("Article 21");
  });

  it("asks a public register to opt out rather than to erase", () => {
    const { body } = draftLetter({ ...base, legalBasis: "source_optout" });
    expect(body).toContain("publicly available version");
    expect(body).not.toContain("Article 17");
  });
});

describe("finding the right address to write to", () => {
  it("prefers a data protection officer over anything else", () => {
    const page = "Contact us at info@acme.com or our DPO at dpo@acme.com for data requests.";
    expect(pickPrivacyContact(page, "acme.com").best).toBe("dpo@acme.com");
  });

  it("prefers an address on their own domain", () => {
    const page = "privacy@someagency.co.uk handles this for privacy@acme.com";
    expect(pickPrivacyContact(page, "acme.com").best).toBe("privacy@acme.com");
  });

  it("will not pass off a general enquiries address as a finding", () => {
    const found = pickPrivacyContact("Questions? info@acme.com", "acme.com");
    expect(found.best).toBeNull();           // not good enough to save
    expect(found.candidates).toContain("info@acme.com"); // but still worth showing
  });

  it("ignores image filenames and no-reply addresses", () => {
    const found = pickPrivacyContact("logo@2x.png noreply@acme.com privacy@acme.com", "acme.com");
    expect(found.candidates).not.toContain("noreply@acme.com");
    expect(found.best).toBe("privacy@acme.com");
  });
});

describe("how details are written in a letter", () => {
  it("puts the space back in a postcode", () => {
    expect(ukPostcode("LS11AA")).toBe("LS1 1AA");
    expect(ukPostcode("sw1a2aa")).toBe("SW1A 2AA");
    expect(ukPostcode(null)).toBe("");
  });

  it("writes a date as the day it is in London, not in UTC", () => {
    // a date kept as midnight London on 1 June is 23:00 on 31 May in UTC, and going through UTC
    // would put the wrong day in a legal letter
    expect(londonDate(new Date("2019-05-31T23:00:00Z"))).toBe("2019-06-01");
    expect(londonDate(new Date("2019-01-15T00:00:00Z"))).toBe("2019-01-15");
    expect(londonDate(null)).toBeNull();
  });
});

describe("working out what was typed", () => {
  it("knows an email address", () => {
    expect(detectKind("me@example.com")).toBe("email");
    expect(detectKind("  Me.Name+tag@sub.example.co.uk ")).toBe("email");
  });

  it("knows a phone number in the shapes people actually write", () => {
    expect(detectKind("07700 900123")).toBe("phone");
    expect(detectKind("+44 7700 900123")).toBe("phone");
    expect(detectKind("(0113) 496 0000")).toBe("phone");
  });

  it("knows an address by its number, its street word, or its postcode", () => {
    expect(detectKind("12 Example Street, Leeds")).toBe("address");
    expect(detectKind("Rose Cottage, Mill Lane")).toBe("address");
    expect(detectKind("LS8 4JY")).toBe("address");
    expect(detectKind("ls8 4jy")).toBe("address");
  });

  it("treats anything typed alongside a postcode as an address", () => {
    expect(detectKind("Flat C", true)).toBe("address");
  });

  it("knows a National Insurance number before it mistakes it for a name", () => {
    expect(detectKind("QQ 12 34 56 C")).toBe("nino");
    expect(detectKind("qq123456c")).toBe("nino");
  });

  it("knows a date of birth", () => {
    expect(detectKind("01/01/1990")).toBe("dob");
    expect(detectKind("1-1-90")).toBe("dob");
  });

  it("treats two or more ordinary words as a name, and one odd word as a username", () => {
    expect(detectKind("Jane Smith")).toBe("name");
    expect(detectKind("Mary-Anne O'Brien")).toBe("name");
    expect(detectKind("xX_gamer_99")).toBe("username");
  });

  it("falls back to an address when only a postcode was filled in", () => {
    expect(detectKind("", true)).toBe("address");
  });
});

describe("reading what a reply means", () => {
  it("spots that the details are gone", () => {
    expect(readReplyIntent("Re: your request", "Your details have been removed from our site.")).toBe("complete");
    expect(statusForIntent("complete")).toEqual({ status: "complete", outcome: "removed" });
  });

  it("treats holding nothing as a good outcome rather than a refusal", () => {
    // "we do not hold any data about you" contains none of the refusal words but is easy to get wrong
    expect(readReplyIntent("Re", "We do not hold any personal data relating to you.")).toBe("no_record");
    expect(statusForIntent("no_record").status).toBe("complete");
  });

  it("spots a refusal, and the lawful kind too", () => {
    expect(readReplyIntent("Re", "We are unable to comply with your request.")).toBe("refused");
    expect(readReplyIntent("Re", "This data is exempt from erasure under our legal obligation.")).toBe("refused");
  });

  it("puts a demand for identity documents ahead of its own polite acknowledgement", () => {
    // these replies almost always say "we have received your request" as well, and filing them as
    // merely acknowledged would leave you waiting on a ball that is in your court
    const reply = "We have received your request. Before we proceed please send proof of your identity.";
    expect(readReplyIntent("Re", reply)).toBe("needs_id");
    expect(statusForIntent("needs_id")).toEqual({ status: "in_progress", outcome: "needs_id" });
  });

  it("spots a plain acknowledgement", () => {
    expect(readReplyIntent("Re", "We acknowledge receipt and will respond within one month.")).toBe("acknowledged");
    expect(statusForIntent("acknowledged").outcome).toBeNull();
  });

  it("says it does not know rather than guessing", () => {
    expect(readReplyIntent("Out of office", "I am away until Monday.")).toBe("unknown");
    expect(statusForIntent("unknown").status).toBe("in_progress");
  });
});
