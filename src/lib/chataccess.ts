import type { User } from "@/db/schema";

type Conv = { userId: string; scope: "BUSINESS" | "PERSONAL"; sharedWith: string[] };

/**
 * Who can open and write in a chat.
 * Personal chats: only the person who started them. Never shared, not even with the owner's team.
 * Business chats: whoever started it, the owner (who can review and pick up any team chat), and anyone it is shared with.
 */
export function canUseChat(user: User, c: Conv) {
  if (c.userId === user.id) return true;
  if (c.scope === "PERSONAL") return false;
  return user.role === "OWNER" || c.sharedWith.includes(user.id);
}

/** Business chats can be shared by the person who started them, or by the owner. */
export function canShareChat(user: User, c: Conv) {
  return c.scope === "BUSINESS" && (c.userId === user.id || user.role === "OWNER");
}
