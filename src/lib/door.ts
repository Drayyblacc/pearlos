import "server-only";
import { getSecret } from "./secrets";
import { safeFetch } from "./netguard";
import { doorHeaders } from "./doorsign";

// The one way Pearl OS talks to the client app. The contract is in docs/client_app_door.md.
// Pearl OS always calls the app. Nothing here listens.

export class DoorError extends Error {
  constructor(public code: string, message: string, public status = 0) { super(message); }
}

/**
 * True only when the app refused a call because its key was already used for a different call. That is the one
 * refusal which means an earlier call under that key did land. Every other conflict means nothing was done.
 */
export const reusedKey = (e: unknown) => e instanceof DoorError && e.code === "conflict" && /idempotency_key was already used/i.test(e.message);

export async function doorConfigured() {
  return !!(await getSecret("PEARL_DOOR_URL")) && !!(await getSecret("PEARL_DOOR_SECRET"));
}

/**
 * Calls one job. A write must carry an idempotency key made from the record it is about, so sending it twice
 * (after a timeout, say) can never do the thing twice.
 */
export async function callDoor<T = Record<string, unknown>>(job: string, args: Record<string, unknown>, opts: { key?: string; silent?: boolean } = {}): Promise<T & { schemaVersion: number }> {
  const url = await getSecret("PEARL_DOOR_URL"), secret = await getSecret("PEARL_DOOR_SECRET");
  if (!url || !secret) throw new DoorError("not_connected", "The client app is not connected. Add the door address and secret in Settings, Connections.");
  if (secret.length < 32) throw new DoorError("not_connected", "The door secret is shorter than 32 characters. Create a longer one and set it in both places.");
  // "silent" is always sent, as every example from the door shows it
  const body = JSON.stringify({ job, args, silent: !!opts.silent, ...(opts.key ? { idempotency_key: opts.key } : {}) });
  let res: Response;
  try { res = await safeFetch(url, { method: "POST", headers: doorHeaders(secret, body), body, signal: AbortSignal.timeout(30_000) }, 0); }
  catch (e) { throw new DoorError("unreachable", `The client app could not be reached: ${(e as Error).message}`); }
  let out: { ok?: boolean; result?: T; schema_version?: number; error?: { code?: string; message?: string } } | null = null;
  try { out = await res.json(); } catch { /* not JSON */ }
  if (!res.ok || !out?.ok) {
    const code = out?.error?.code ?? (res.status === 401 ? "unauthorised" : "failed");
    const hint = code === "unauthorised" ? " Check the door secret is the same in both places and this server's clock is right." : "";
    throw new DoorError(code, `The client app refused ${job}: ${out?.error?.message ?? `it answered ${res.status}`}.${hint}`, res.status);
  }
  return { ...(out.result as T), schemaVersion: out.schema_version ?? 0 };
}
