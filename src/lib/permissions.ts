import type { User } from "@/db/schema";

export const MODULES = {
  clients: "Clients",
  projects: "Projects and tasks",
  finance: "Invoices and finance",
  ai: "AI chat",
  queue: "Approvals (inbox agent)",
  routines: "Routines",
  hosting: "Hosting and domains (20i)",
  sales: "Sales pipeline and prospects",
  monitors: "Website monitoring",
  memory: "Memory",
  inbox: "Inbox",
  calendar: "Calendar",
  privacy: "Privacy and data removal",
} as const;

export type Module = keyof typeof MODULES | "team" | "activity" | "settings";

type U = Pick<User, "role" | "modules">;

export function canOpen(user: U, module: Module) {
  if (user.role === "OWNER") return true;
  if (module === "activity" || module === "settings") return false; // owner only
  if (module === "team") return user.role === "ADMIN";
  // Privacy is never granted by rank. It holds one person's own breach findings, address history and
  // identity numbers, so an admin has to be given it deliberately, the same as anyone else. Even once
  // granted, a person only ever sees their own records: that is enforced per row, not here, in
  // src/lib/privacy.ts. Do not move this below the ADMIN line.
  if (module === "privacy") return user.modules.includes(module);
  if (user.role === "ADMIN") return true;
  return user.modules.includes(module);
}

export const isOwner = (u: U) => u.role === "OWNER";

/** Can `actor` edit the account `target`? Owner edits anyone; admin edits members only. */
export function canManageUser(actor: U & { id: string }, target: U & { id: string }) {
  if (actor.role === "OWNER") return true;
  if (actor.role === "ADMIN") return target.role === "MEMBER";
  return false;
}
