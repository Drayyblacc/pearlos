// Works out what bringing clients and care plans in from the client app would do, before anything is saved.
// No database or network here, so every rule is tested.

export type AppClient = { id: string; name: string; contact_name: string | null; contact_email: string | null; contact_phone: string | null; website: string | null; notes: string | null; status: string; external_ref: string | null };
export type AppMember = { client_id: string; profile_id: string; is_primary: boolean };
export type AppProfile = { id: string; email: string; full_name: string; role: string; phone: string | null; is_active: boolean; job_title?: string | null; is_owner?: boolean };
export type AppRetainer = { id: string; client_id: string; plan_name: string; amount: number | string; billing_interval: string; status: string; renewal_date: string; currency?: string | null; services?: string | null };
export type PearlClient = { id: string; name: string; company: string | null; email: string | null; appId: string | null };

export type ClientStep = {
  appId: string; name: string; status: string;
  /** linked: already joined. link: join to the Pearl OS client named. create: make a new one. unclear: more than one could be it. */
  action: "linked" | "link" | "create" | "unclear";
  pearlId: string | null; pearlName: string | null; why: string;
  contact: { name: string; email: string | null; phone: string | null };
  /** other people with a login for this client in the app, kept in the client's notes */
  logins: string[];
  /** ticked by default */
  pick: boolean;
  /** the app already holds this Pearl OS client's id, so only Pearl OS's side of the join is missing */
  known?: boolean;
};

const key = (v: string | null | undefined) => (v ?? "").trim().toLowerCase().replace(/\s+/g, " ");

/**
 * One step per client in the app. A client already in Pearl OS is joined, not copied: matched first by email address,
 * then by name. When two Pearl OS clients could be the one, nothing is guessed.
 */
export function planClients(app: AppClient[], members: AppMember[], profiles: AppProfile[], pearl: PearlClient[]): ClientStep[] {
  const person = new Map(profiles.map((p) => [p.id, p]));
  const taken = new Set(pearl.filter((p) => p.appId).map((p) => p.appId as string));
  const free = pearl.filter((p) => !p.appId);
  const used = new Set<string>();
  return [...app].sort((a, b) => key(a.name).localeCompare(key(b.name))).map((c) => {
    const people = members.filter((m) => m.client_id === c.id).map((m) => ({ m, p: person.get(m.profile_id) })).filter((x): x is { m: AppMember; p: AppProfile } => !!x.p && x.p.role === "client" && x.p.is_active)
      .sort((a, b) => Number(b.m.is_primary) - Number(a.m.is_primary));
    const first = people[0]?.p;
    const contact = { name: c.contact_name?.trim() || first?.full_name || c.name, email: (c.contact_email?.trim() || first?.email || null)?.toLowerCase() ?? null, phone: c.contact_phone?.trim() || first?.phone || null };
    const logins = people.filter((x) => key(x.p.email) !== key(contact.email)).map((x) => `${x.p.full_name} <${x.p.email}>`);
    const base = { appId: c.id, name: c.name, status: c.status, contact, logins };
    if (taken.has(c.id)) { const p = pearl.find((x) => x.appId === c.id)!; return { ...base, action: "linked" as const, pearlId: p.id, pearlName: p.company || p.name, why: "Already joined", pick: false }; }
    // the app may already hold the Pearl OS id, from a join that was cut off half way: finish it, never make a second client
    const named = c.external_ref ? free.find((p) => p.id === c.external_ref && !used.has(p.id)) : undefined;
    if (named) { used.add(named.id); return { ...base, action: "link" as const, pearlId: named.id, pearlName: named.company || named.name, why: "Already joined on the client app's side", pick: true, known: true }; }
    const emails = new Set([contact.email, ...people.map((x) => x.p.email)].map(key).filter(Boolean));
    const byEmail = free.filter((p) => !used.has(p.id) && p.email && emails.has(key(p.email)));
    const byName = free.filter((p) => !used.has(p.id) && key(c.name) && (key(p.company) === key(c.name) || key(p.name) === key(c.name)));
    const hits = byEmail.length ? byEmail : byName;
    if (hits.length === 1) { used.add(hits[0].id); return { ...base, action: "link" as const, pearlId: hits[0].id, pearlName: hits[0].company || hits[0].name, why: byEmail.length ? "Same email address" : "Same name", pick: true }; }
    if (hits.length > 1) return { ...base, action: "unclear" as const, pearlId: null, pearlName: hits.map((h) => h.company || h.name).join(", "), why: `${hits.length} clients in Pearl OS could be this one. Merge or rename them, then read again`, pick: false };
    // an archived client is offered but not ticked, so old clients are not brought back by accident
    return { ...base, action: "create" as const, pearlId: null, pearlName: null, why: c.status === "archived" ? "Archived in the client app" : "Not in Pearl OS yet", pick: c.status !== "archived" };
  });
}

export type PlanStep = {
  appId: string; clientAppId: string; name: string; amount: number; currency: string; interval: "monthly" | "yearly" | null; nextDate: string;
  action: "create" | "have" | "skip"; why: string; pick: boolean;
};

/**
 * One step per care plan. Plans come in switched off, so nothing is invoiced until a person has checked the
 * amount and date and switched it on.
 */
export function planPlans(retainers: AppRetainer[], have: Set<string>, today = new Date()): PlanStep[] {
  const now = today.toISOString().slice(0, 10);
  return retainers.map((r) => {
    const amount = Number(r.amount), interval = r.billing_interval === "monthly" ? "monthly" as const : r.billing_interval === "annual" ? "yearly" as const : null;
    const base = { appId: r.id, clientAppId: r.client_id, name: r.plan_name, amount, currency: (r.currency || "GBP").toUpperCase(), interval, nextDate: String(r.renewal_date).slice(0, 10) };
    if (have.has(r.id)) return { ...base, action: "have" as const, why: "Already in Pearl OS", pick: false };
    if (r.status === "cancelled") return { ...base, action: "skip" as const, why: "Cancelled in the client app", pick: false };
    if (!interval) return { ...base, action: "skip" as const, why: `Billed ${r.billing_interval}. Pearl OS bills monthly or yearly, so add this one by hand`, pick: false };
    if (!(amount > 0)) return { ...base, action: "skip" as const, why: "No amount set", pick: false };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(base.nextDate)) return { ...base, action: "skip" as const, why: "No renewal date", pick: false };
    const notes = [r.status === "paused" ? "paused in the client app" : "", base.nextDate < now ? "its renewal date has passed, so set the right date before switching it on" : ""].filter(Boolean);
    return { ...base, action: "create" as const, why: `Comes in switched off${notes.length ? `; ${notes.join("; ")}` : ""}`, pick: true };
  });
}

export type PearlUser = { id: string; email: string; name: string; active: boolean };
export type StaffStep = {
  appId: string; name: string; email: string; jobTitle: string | null; appRole: string;
  /** have: this email already signs in to Pearl OS. create: make an account. skip: cannot be brought in, see why. */
  action: "have" | "create" | "skip";
  why: string;
  pick: boolean;
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * One step per member of staff in the client app: everyone whose login there is not a client login. Matched to
 * Pearl OS accounts by email address only, case ignored. The app's own login for Pearl OS, people switched off in
 * the app, and a second profile with an email already seen are never brought in. Passwords are not part of this at
 * all: the door does not hand them over, and each person chooses their own.
 */
export function planStaff(profiles: AppProfile[], users: PearlUser[]): StaffStep[] {
  const mine = new Map(users.map((u) => [key(u.email), u]));
  const seen = new Set<string>();
  const steps: StaffStep[] = [];
  for (const p of [...profiles].sort((a, b) => key(a.full_name).localeCompare(key(b.full_name)))) {
    if (p.role === "client") continue;
    const email = key(p.email), name = (p.full_name ?? "").trim() || email;
    // the profile the app writes Pearl OS's own messages under is not a person
    if (/^pearl[-_. ]?os@/.test(email) || key(p.full_name) === "pearl os") continue;
    const base = { appId: p.id, name, email, jobTitle: p.job_title?.trim() || null, appRole: p.role };
    const has = mine.get(email);
    if (has) steps.push({ ...base, action: "have", why: has.active ? `Already signs in here as ${has.name}` : `Has an account here that is suspended: ${has.name}`, pick: false });
    else if (!p.is_active) steps.push({ ...base, action: "skip", why: "Switched off in the client app", pick: false });
    else if (!EMAIL.test(email) || email.length > 254) steps.push({ ...base, action: "skip", why: "No usable email address", pick: false });
    else if (seen.has(email)) steps.push({ ...base, action: "skip", why: "A second login with the same email address", pick: false });
    else steps.push({ ...base, action: "create", why: "New account, as a member", pick: true });
    seen.add(email);
  }
  return steps;
}
