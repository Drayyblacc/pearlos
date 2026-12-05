// How a request to the client app's door is signed. Kept apart from the network code so the exact bytes are tested.
import { createHmac, randomBytes } from "node:crypto";

/** lower case hex of HMAC-SHA256(secret, timestamp + "." + nonce + "." + body) */
export function signDoor(secret: string, timestamp: number | string, nonce: string, body: string) {
  return createHmac("sha256", secret).update(`${timestamp}.${nonce}.${body}`).digest("hex");
}

export function doorHeaders(secret: string, body: string, now = Date.now(), nonce = randomBytes(16).toString("hex")) {
  const timestamp = Math.floor(now / 1000);
  return { "content-type": "application/json", "x-pearl-timestamp": String(timestamp), "x-pearl-nonce": nonce, "x-pearl-signature": signDoor(secret, timestamp, nonce, body) };
}
