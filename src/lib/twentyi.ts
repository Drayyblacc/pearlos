import "server-only";
import { getSecret } from "./secrets";

// 20i reseller API: the general API key, base64 encoded, as a bearer token.
async function api(path: string) {
  const key = await getSecret("TWENTYI_API_KEY");
  if (!key) throw new Error("20i is not connected. Add the general API key in Settings, Connections.");
  const r = await fetch(`https://api.20i.com${path}`, {
    headers: { authorization: `Bearer ${Buffer.from(key.trim()).toString("base64")}`, accept: "application/json" },
    signal: AbortSignal.timeout(25000),
  });
  if (!r.ok) throw new Error(`20i answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

export type Hosting = { id: string; name: string; type: string; enabled: boolean | null };
export type Domain = { id: string; name: string; expiry: Date | null };

const pick = (o: Record<string, unknown>, ...keys: string[]) => { for (const k of keys) if (o[k] != null && o[k] !== "") return o[k]; return null; };

export async function listHosting(): Promise<Hosting[]> {
  const j = await api("/package");
  return (Array.isArray(j) ? j : []).map((p: Record<string, unknown>) => ({
    id: String(pick(p, "id") ?? ""), name: String(pick(p, "name", "domain") ?? "unnamed"),
    type: String(pick(p, "packageTypeName", "packageType", "type") ?? ""), enabled: typeof p.enabled === "boolean" ? p.enabled : null,
  }));
}

export async function listDomains(): Promise<Domain[]> {
  const j = await api("/domain");
  return (Array.isArray(j) ? j : []).map((d: Record<string, unknown>) => {
    const exp = pick(d, "expiryDate", "expiry_date", "expires", "expiry");
    return { id: String(pick(d, "id") ?? ""), name: String(pick(d, "name", "domain") ?? ""), expiry: exp ? new Date(String(exp)) : null };
  });
}

export const testTwentyi = async () => (await listHosting()).length;
