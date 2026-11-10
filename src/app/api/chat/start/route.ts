import { NextResponse } from "next/server";
import { db, t } from "@/db";
import { currentUser } from "@/lib/auth";
import { canOpen } from "@/lib/permissions";

/** Starts a business chat for the voice assistant in the side menu, so what is said there is saved like any other chat. */
export async function POST() {
  const user = await currentUser();
  if (!user || !canOpen(user, "ai")) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const [c] = await db.insert(t.conversations).values({ userId: user.id, scope: "BUSINESS" }).returning();
  return NextResponse.json({ id: c.id });
}
