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
const secret = () => new TextEncoder().encode(process.env.SESSION_SECRET!);

export async function hashPassword(pw: string) {
  return bcrypt.hash(pw, 12);
}

export async function clientInfo() {
  const h = await headers();
  return {
    ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? h.get("x-real-ip") ?? null,
    userAgent: h.get("user-agent"),
  };
}

export async function login(email: string, password: string) {
  const [user] = await db.select().from(t.users).where(eq(t.users.email, email.toLowerCase().trim()));
  if (!user || !user.active) return null;
  if (!(await bcrypt.compare(password, user.passwordHash))) return null;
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
    secure: process.env.APP_URL?.startsWith("https"),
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
      const { payload } = await jwtVerify(token, secret());
      await db.update(t.sessions).set({ revoked: true }).where(eq(t.sessions.id, payload.sid as string));
    } catch {}
  }
  jar.delete(COOKIE);
}

export const currentUser = cache(async (): Promise<User | null> => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret());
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
