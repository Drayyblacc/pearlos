import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { SignJWT, jwtVerify } from "jose";
import bcrypt from "bcryptjs";
import { and, eq } from "drizzle-orm";
import { cache } from "react";
import { db, t } from "@/db";
import type { User } from "@/db/schema";
import { canOpen, type Module } from "./permissions";

const COOKIE = "pearl_session";
const DAYS = 14;
const secret = () => {
  const v = process.env.SESSION_SECRET ?? "";
  // a short or missing secret would let anyone forge a sign in
  if (v.length < 32) throw new Error("SESSION_SECRET is missing or too short. Set it to at least 32 random characters (openssl rand -hex 32).");
  return new TextEncoder().encode(v);
};
// compared against when the email is unknown, so a wrong email takes as long as a wrong password
const DUMMY_HASH = bcrypt.hashSync("pearl-os-no-such-user", 12);

export async function hashPassword(pw: string) {
  return bcrypt.hash(pw, 12);
}

export async function clientInfo() {
  const h = await headers();
  return {
    // the last address in the list is the one the proxy in front of Pearl OS saw for itself. Anything before it was
    // supplied by the visitor and could be made up to dodge the limit on sign in attempts or to falsify the record
    ip: h.get("x-forwarded-for")?.split(",").pop()?.trim() || h.get("x-real-ip") || null,
    userAgent: h.get("user-agent"),
  };
}

/** Checks the email and password only. Nobody is signed in by this. */
export async function verifyLogin(email: string, password: string) {
  const [user] = await db.select().from(t.users).where(eq(t.users.email, email.toLowerCase().trim()));
  const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  return !user || !user.active || !ok ? null : user;
}

export async function login(email: string, password: string) {
  const user = await verifyLogin(email, password);
  return user ? startSession(user) : null;
}

/** Signs a person in. Call only after the password, and the second step if they use one, have been checked. */
export async function startSession(user: typeof t.users.$inferSelect) {
  const info = await clientInfo();
  const expiresAt = new Date(Date.now() + DAYS * 864e5);
  const [s] = await db
    .insert(t.sessions)
    .values({ userId: user.id, expiresAt, ip: info.ip, userAgent: info.userAgent })
    .returning();
  const token = await new SignJWT({ sid: s.id })
    .setProtectedHeader({ alg: "HS256" })
    .setExpirationTime(expiresAt)
    .sign(secret());
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: !!process.env.APP_URL?.startsWith("https"),
    priority: "high",
    path: "/",
    expires: expiresAt,
  });
  return user;
}

export async function logout() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) {
    try {
      const { payload } = await jwtVerify(token, secret(), { algorithms: ["HS256"] });
      await db.update(t.sessions).set({ revoked: true }).where(eq(t.sessions.id, payload.sid as string));
    } catch {}
  }
  jar.delete(COOKIE);
}

/** The id of the session this request is signed in with, or null. */
export async function currentSessionId(): Promise<string | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  try { return ((await jwtVerify(token, secret(), { algorithms: ["HS256"] })).payload.sid as string) ?? null; } catch { return null; }
}

export async function checkPassword(user: User, password: string) {
  return bcrypt.compare(password, user.passwordHash);
}

export const currentUser = cache(async (): Promise<User | null> => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret(), { algorithms: ["HS256"] });
    const rows = await db
      .select({ user: t.users, session: t.sessions })
      .from(t.sessions)
      .innerJoin(t.users, eq(t.users.id, t.sessions.userId))
      .where(and(eq(t.sessions.id, payload.sid as string), eq(t.sessions.revoked, false)));
    const row = rows[0];
    if (!row || !row.user.active || row.session.expiresAt < new Date()) return null;
    // touch last seen at most once a minute
    if (!row.user.lastSeenAt || Date.now() - row.user.lastSeenAt.getTime() > 60_000) {
      await db.update(t.users).set({ lastSeenAt: new Date() }).where(eq(t.users.id, row.user.id));
    }
    return row.user;
  } catch {
    return null;
  }
});

/** Use at the top of every page and server action. */
export async function requireUser(module?: Module) {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (module && !canOpen(user, module)) redirect("/?denied=" + module);
  return user;
}
