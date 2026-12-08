import { describe, expect, it } from "vitest";
import { buildReport, outagesIn, uptime, worthSending, type ReportFacts } from "./clientreport";

const site = { name: "acme.example", checks: 8640, okChecks: 8640, outages: 0, longestMinutes: 0, avgMs: 820, sslDaysLeft: 60 };
const facts: ReportFacts = { company: "Acme Ltd", contact: "Ann Reed", sender: "Confluxus", monthName: "November 2026", sites: [site], work: ["WordPress updated to 6.9"], backups: 1, scans: { run: 4, flagged: 0 }, quarantined: 0, queries: 2 };

describe("uptime as a client reads it", () => {
  it("is 100% only when every check passed", () => {
    expect(uptime(site)).toBe("100%");
    expect(uptime({ ...site, okChecks: 8639 })).toBe("99.98%");
    expect(uptime({ ...site, checks: 100000, okChecks: 99999 })).toBe("99.99%");
    expect(uptime({ ...site, checks: 0, okChecks: 0 })).toBe("not measured");
  });
  it("counts interruptions and the longest one", () => {
    const at = (m: number) => new Date(Date.UTC(2026, 10, 1, 0, m));
    expect(outagesIn([{ at: at(0), ok: true }, { at: at(5), ok: false }, { at: at(10), ok: false }, { at: at(15), ok: true }, { at: at(20), ok: false }, { at: at(25), ok: true }])).toEqual({ outages: 2, longestMinutes: 10 });
    expect(outagesIn([{ at: at(0), ok: true }])).toEqual({ outages: 0, longestMinutes: 0 });
    expect(outagesIn([{ at: at(0), ok: false }, { at: at(30), ok: false }])).toEqual({ outages: 1, longestMinutes: 30 });
  });
});

describe("the monthly report", () => {
  it("says what was done in plain words", () => {
    const r = buildReport(facts);
    expect(r.subject).toBe("Acme Ltd: your November 2026 report from Confluxus");
    expect(r.body).toContain("Hi Ann,");
    expect(r.body).toContain("acme.example: up 100% of the time, answering in 0.8 seconds on average.");
    expect(r.body).toContain("- WordPress updated to 6.9");
    expect(r.body).toContain("1 backup taken before changes were made.");
    expect(r.body).toContain("4 malware scans run, all clean.");
    expect(r.body).toContain("We answered 2 questions from you this month.");
    expect(r.body).not.toMatch(/undefined|null|NaN/);
  });
  it("is honest about an outage and about malware that was found", () => {
    const r = buildReport({ ...facts, sites: [{ ...site, okChecks: 8600, outages: 2, longestMinutes: 95 }], scans: { run: 4, flagged: 1 }, quarantined: 2 });
    expect(r.body).toContain("up 99.53% of the time");
    expect(r.body).toContain("2 interruptions, the longest about 1.6 hours.");
    expect(r.body).toContain("1 scan found something, which we dealt with.");
    expect(r.body).toContain("2 suspicious files removed from the site and held safely.");
  });
  it("leaves out a section with nothing in it", () => {
    const r = buildReport({ ...facts, work: [], backups: 0, scans: { run: 0, flagged: 0 }, queries: 0 });
    expect(r.body).not.toContain("MAINTENANCE");
    expect(r.body).not.toContain("SECURITY");
    expect(r.body).not.toContain("SUPPORT");
  });
  it("is not sent when there is nothing to say", () => {
    expect(worthSending(facts)).toBe(true);
    expect(worthSending({ ...facts, sites: [{ ...site, checks: 10, okChecks: 10 }], work: [], queries: 0 })).toBe(false);
    expect(worthSending({ ...facts, sites: [], work: ["x"], queries: 0 })).toBe(true);
  });
});
