import { describe, expect, it } from "vitest";
import { planClients, planPlans, planStaff, type AppClient, type AppMember, type AppProfile, type AppRetainer, type PearlClient } from "./appimport";

const c = (o: Partial<AppClient> & { id: string; name: string }): AppClient => ({ contact_name: null, contact_email: null, contact_phone: null, website: null, notes: null, status: "active", external_ref: null, ...o });
const p = (id: string, email: string, full_name: string, o: Partial<AppProfile> = {}): AppProfile => ({ id, email, full_name, role: "client", phone: null, is_active: true, ...o });
const mine = (o: Partial<PearlClient> & { id: string; name: string }): PearlClient => ({ company: null, email: null, appId: null, ...o });

describe("joining clients", () => {
  const profiles = [p("p1", "ann@acme.example", "Ann Reed"), p("p2", "bob@acme.example", "Bob Low"), p("p3", "staff@us.example", "Staff", { role: "staff" }), p("p4", "gone@acme.example", "Gone", { is_active: false })];
  const members: AppMember[] = [{ client_id: "a1", profile_id: "p2", is_primary: false }, { client_id: "a1", profile_id: "p1", is_primary: true }, { client_id: "a1", profile_id: "p3", is_primary: false }, { client_id: "a1", profile_id: "p4", is_primary: false }];

  it("joins by email address before name, and takes the contact from the primary login", () => {
    const [s] = planClients([c({ id: "a1", name: "Acme Care Ltd" })], members, profiles, [mine({ id: "m1", name: "Someone Else", company: "Acme Care Ltd" }), mine({ id: "m2", name: "Ann", email: "ANN@acme.example" })]);
    expect(s).toMatchObject({ action: "link", pearlId: "m2", why: "Same email address", pick: true, contact: { name: "Ann Reed", email: "ann@acme.example" } });
    expect(s.logins).toEqual(["Bob Low <bob@acme.example>"]);   // staff and switched off logins are left out
  });
  it("joins by name when no email matches, ignoring case and spacing", () => {
    const [s] = planClients([c({ id: "a1", name: "Acme  care LTD" })], [], [], [mine({ id: "m1", name: "Ann", company: "acme care ltd" })]);
    expect(s).toMatchObject({ action: "link", pearlId: "m1", why: "Same name" });
  });
  it("never guesses between two that could be it", () => {
    const [s] = planClients([c({ id: "a1", name: "Twin Co" })], [], [], [mine({ id: "m1", name: "A", company: "Twin Co" }), mine({ id: "m2", name: "Twin Co" })]);
    expect(s).toMatchObject({ action: "unclear", pick: false, pearlId: null });
  });
  it("leaves alone a client already joined, and does not reuse a Pearl OS client joined elsewhere", () => {
    const steps = planClients([c({ id: "a1", name: "Acme" }), c({ id: "a2", name: "Acme" })], [], [], [mine({ id: "m1", name: "Acme", appId: "a1" })]);
    expect(steps.map((s) => s.action)).toEqual(["linked", "create"]);
  });
  it("does not join two app clients to the same Pearl OS client", () => {
    const steps = planClients([c({ id: "a1", name: "Acme" }), c({ id: "a2", name: "Acme" })], [], [], [mine({ id: "m1", name: "Acme" })]);
    expect(steps.map((s) => [s.action, s.pearlId])).toEqual([["link", "m1"], ["create", null]]);
  });
  it("finishes a join the app already knows about, ahead of any name or email match", () => {
    const steps = planClients([c({ id: "a1", name: "Acme", external_ref: "m2" })], [], [], [mine({ id: "m1", name: "Acme" }), mine({ id: "m2", name: "Quite Different" })]);
    expect(steps[0]).toMatchObject({ action: "link", pearlId: "m2", known: true });
  });
  it("offers an archived client unticked, and uses the app's own contact fields when filled", () => {
    const [s] = planClients([c({ id: "a1", name: "Old Co", status: "archived", contact_name: "Pat", contact_email: "Pat@old.example", contact_phone: "0113 000" })], [], [], []);
    expect(s).toMatchObject({ action: "create", pick: false, contact: { name: "Pat", email: "pat@old.example", phone: "0113 000" } });
  });
});

describe("bringing in care plans", () => {
  const r = (o: Partial<AppRetainer>): AppRetainer => ({ id: "r1", client_id: "a1", plan_name: "Care plan", amount: "49.00", billing_interval: "monthly", status: "active", renewal_date: "2027-01-01", ...o });
  const today = new Date("2026-12-06T10:00:00Z");
  it("brings a monthly or annual plan in switched off, in pounds unless the app says otherwise", () => {
    expect(planPlans([r({}), r({ id: "r2", billing_interval: "annual", currency: "zar" })], new Set(), today)).toMatchObject([
      { action: "create", interval: "monthly", amount: 49, currency: "GBP", nextDate: "2027-01-01", pick: true },
      { action: "create", interval: "yearly", currency: "ZAR" },
    ]);
  });
  it("leaves out what it cannot bill and says why", () => {
    const s = planPlans([r({ billing_interval: "quarterly" }), r({ status: "cancelled" }), r({ amount: 0 }), r({ renewal_date: "" })], new Set(), today);
    expect(s.map((x) => x.action)).toEqual(["skip", "skip", "skip", "skip"]);
    expect(s[0].why).toContain("quarterly");
  });
  it("never brings the same plan in twice", () => { expect(planPlans([r({})], new Set(["r1"]), today)[0]).toMatchObject({ action: "have", pick: false }); });
  it("warns when the renewal date has already passed", () => { expect(planPlans([r({ renewal_date: "2026-11-01" })], new Set(), today)[0].why).toContain("renewal date has passed"); });
});

describe("bringing staff in", () => {
  const users = [{ id: "u1", email: "Dereck@us.example", name: "Dereck", active: true }, { id: "u2", email: "old@us.example", name: "Old Hand", active: false }];
  const staff = (id: string, email: string, full_name: string, o: Partial<AppProfile> = {}) => p(id, email, full_name, { role: "staff", ...o });

  it("offers an account to staff who do not sign in here yet, and never to a client login", () => {
    const steps = planStaff([staff("s1", "New@us.example", "New Person", { job_title: " Developer " }), p("c1", "ann@acme.example", "Ann Reed")], users);
    expect(steps).toEqual([{ appId: "s1", name: "New Person", email: "new@us.example", jobTitle: "Developer", appRole: "staff", action: "create", why: "New account, as a member", pick: true }]);
  });
  it("matches by email whatever the capitals, and says when the account here is suspended", () => {
    const steps = planStaff([staff("s1", "dereck@US.example", "Dereck Y", { role: "admin", is_owner: true }), staff("s2", "old@us.example", "Old Hand")], users);
    expect(steps.map((s) => [s.action, s.why])).toEqual([["have", "Already signs in here as Dereck"], ["have", "Has an account here that is suspended: Old Hand"]]);
    expect(steps.every((s) => !s.pick)).toBe(true);
  });
  it("leaves out the app's own Pearl OS login, people switched off, bad addresses and a repeated address", () => {
    const steps = planStaff([staff("s0", "pearl-os@us.example", "Pearl OS"), staff("s00", "bot@us.example", "pearl  OS"), staff("s1", "gone@us.example", "Gone", { is_active: false }), staff("s2", "not an email", "Odd"), staff("s3", "twin@us.example", "A Twin"), staff("s4", "TWIN@us.example", "B Twin")], users);
    expect(steps.map((s) => [s.name, s.action])).toEqual([["A Twin", "create"], ["B Twin", "skip"], ["Gone", "skip"], ["Odd", "skip"]]);
    expect(steps.find((s) => s.name === "B Twin")?.why).toBe("A second login with the same email address");
  });
});
