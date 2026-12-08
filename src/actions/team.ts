"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { randomBytes } from "crypto";
import { and, eq, ne } from "drizzle-orm";
import { db, t } from "@/db";
import { checkPassword, currentSessionId, hashPassword, requireUser } from "@/lib/auth";
import { canManageUser, MODULES } from "@/lib/permissions";
import { logActivity } from "@/lib/log";
import { str, toNum } from "@/lib/format";

const tempPassword = () => randomBytes(9).toString("base64url");

export type TeamState = { error?: string; ok?: string; created?: { email: string; password: string } } | undefined;

export async function inviteMember(_: TeamState, fd: FormData): Promise<TeamState> {
  const actor = await requireUser("team");
  const email = (str(fd.get("email")) ?? "").toLowerCase();
  const name = str(fd.get("name"));
  // only the owner can make an admin, and nobody can create a second owner
  const role: "ADMIN" | "MEMBER" = actor.role === "OWNER" && fd.get("role") === "ADMIN" ? "ADMIN" : "MEMBER";
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return { error: "Name and valid email required." };
  const [exists] = await db.select().from(t.users).where(eq(t.users.email, email));
  if (exists) return { error: "That email already has an account." };
  const password = tempPassword();
  const modules = Object.keys(MODULES).filter((m) => fd.get(`mod_${m}`) === "on");
  const [u] = await db.insert(t.users).values({ name, email, role, modules, passwordHash: await hashPassword(password) }).returning();
  await logActivity({ userId: actor.id, action: "create", entity: "user", entityId: u.id, summary: `${actor.name} added ${name} as ${role.toLowerCase()}`, meta: { modules } });
  revalidatePath("/team");
  return { created: { email, password } };
}

async function target(id: string) {
  const actor = await requireUser("team");
  const [u] = await db.select().from(t.users).where(eq(t.users.id, id));
  // nobody manages themselves here, and the owner account can never be suspended, reset or deleted by someone else
  if (!u || !canManageUser(actor, u) || u.id === actor.id || u.role === "OWNER") throw new Error("You cannot manage this account.");
  return { actor, u };
}

export async function updateMember(fd: FormData) {
  const { actor, u } = await target(String(fd.get("id")));
  const modules = Object.keys(MODULES).filter((m) => fd.get(`mod_${m}`) === "on");
  const aiProviders = ["ollama", "anthropic", "openrouter", "gemini"].filter((p) => fd.get(`prov_${p}`) === "on");
  if (u.role === "OWNER") throw new Error("The owner account cannot be changed here.");
  const role: "ADMIN" | "MEMBER" = actor.role !== "OWNER" ? "MEMBER" : fd.get("role") === "ADMIN" ? "ADMIN" : fd.get("role") === "MEMBER" ? "MEMBER" : (u.role as "ADMIN" | "MEMBER");
  // free: monthly 0. limits: any mix of day, week and month (empty box = no limit for that period). unlimited: all empty
  const mode = str(fd.get("ai_mode")) ?? "unlimited";
  const lim = (k: string) => { const n = toNum(fd.get(k)); return n != null && n > 0 ? n : null; };
  let caps = { dailyAiCap: null as number | null, weeklyAiCap: null as number | null, monthlyAiCap: null as number | null };
  if (mode === "free") caps = { dailyAiCap: null, weeklyAiCap: null, monthlyAiCap: 0 };
  else if (mode === "capped") caps = { dailyAiCap: lim("cap_day"), weeklyAiCap: lim("cap_week"), monthlyAiCap: lim("cap_month") };
  const changes = { name: str(fd.get("name")) ?? u.name, role, modules, aiProviders, ...caps };
  await db.update(t.users).set(changes).where(eq(t.users.id, u.id));
  await logActivity({ userId: actor.id, action: "update", entity: "user", entityId: u.id, summary: `${actor.name} changed access for ${u.name}`, meta: { before: { role: u.role, modules: u.modules, aiProviders: u.aiProviders, caps: { day: u.dailyAiCap, week: u.weeklyAiCap, month: u.monthlyAiCap } }, after: changes } });
  revalidatePath(`/team/${u.id}`);
}

export async function setActive(fd: FormData) {
  const { actor, u } = await target(String(fd.get("id")));
  const active = fd.get("active") === "1";
  await db.update(t.users).set({ active }).where(eq(t.users.id, u.id));
  if (!active) await db.update(t.sessions).set({ revoked: true }).where(eq(t.sessions.userId, u.id));
  await logActivity({ userId: actor.id, action: "update", entity: "user", entityId: u.id, summary: `${actor.name} ${active ? "reactivated" : "suspended"} ${u.name}` });
  revalidatePath(`/team/${u.id}`);
}

export async function signOutEverywhere(fd: FormData) {
  const { actor, u } = await target(String(fd.get("id")));
  await db.update(t.sessions).set({ revoked: true }).where(and(eq(t.sessions.userId, u.id), eq(t.sessions.revoked, false)));
  await logActivity({ userId: actor.id, action: "update", entity: "user", entityId: u.id, summary: `${actor.name} signed ${u.name} out of all devices` });
  revalidatePath(`/team/${u.id}`);
}

export async function resetPassword(_: TeamState, fd: FormData): Promise<TeamState> {
  const { actor, u } = await target(String(fd.get("id")));
  const password = tempPassword();
  await db.update(t.users).set({ passwordHash: await hashPassword(password) }).where(eq(t.users.id, u.id));
  await db.update(t.sessions).set({ revoked: true }).where(eq(t.sessions.userId, u.id));
  await logActivity({ userId: actor.id, action: "update", entity: "user", entityId: u.id, summary: `${actor.name} reset the password for ${u.name}` });
  return { created: { email: u.email, password } };
}

export async function deleteMember(fd: FormData) {
  const { actor, u } = await target(String(fd.get("id")));
  if (actor.role !== "OWNER") throw new Error("Only the owner can delete accounts.");
  await db.delete(t.users).where(eq(t.users.id, u.id));
  await logActivity({ userId: actor.id, action: "delete", entity: "user", entityId: u.id, summary: `${actor.name} deleted the account of ${u.name}` });
  redirect("/team");
}

export async function changeOwnPassword(_: TeamState, fd: FormData): Promise<TeamState> {
  const user = await requireUser();
  const pw = String(fd.get("password") ?? "");
  // someone at an unlocked screen must not be able to take the account over
  if (!(await checkPassword(user, String(fd.get("current") ?? "")))) {
    await logActivity({ userId: user.id, action: "update", entity: "user", entityId: user.id, summary: `${user.name} tried to change their password with a wrong current password` });
    return { error: "Your current password is not right." };
  }
  if (pw.length < 10) return { error: "Use at least 10 characters." };
  if (pw.length > 200) return { error: "That password is too long." };
  await db.update(t.users).set({ passwordHash: await hashPassword(pw) }).where(eq(t.users.id, user.id));
  // every other device is signed out; this one stays in
  const sid = await currentSessionId();
  await db.update(t.sessions).set({ revoked: true }).where(and(eq(t.sessions.userId, user.id), eq(t.sessions.revoked, false), sid ? ne(t.sessions.id, sid) : undefined));
  await logActivity({ userId: user.id, action: "update", entity: "user", entityId: user.id, summary: `${user.name} changed their password` });
  return { ok: "Password changed. Other devices have been signed out." };
}
