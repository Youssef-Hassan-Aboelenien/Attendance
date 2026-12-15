import { base64ToBytes, bytesToBase64 } from "./encoding";
import { hmacSha256, timingSafeEqual } from "./crypto";

/**
 * Teacher/admin passwords (chosen by the user). Stored as  pw1$<salt b64>$<HMAC-SHA-256(pepper, "PW1|salt|password") b64>.
 *
 * Deliberately a FAST keyed hash: the Workers Free plan allows ~10 ms CPU per request, and a safe PBKDF2 setting
 * measured ~43 ms locally, so a slow hash would not fit. What this gives you: a per-user random salt (equal passwords
 * look different) and a secret pepper that lives only in the Worker (a stolen database alone cannot be attacked offline).
 * What it does NOT give you: resistance to offline guessing if BOTH the database and the pepper leak and the password is
 * weak. Mitigations are online: rate limits, minimum length, generic errors. See docs/SECURITY.md.
 */
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;
export const PASSWORD_SCHEME = "pw1";

const message = (saltB64: string, password: string) => `PW1|${saltB64}|${password}`;

export async function hashPassword(pepper: string, password: string): Promise<string> {
  const salt = bytesToBase64(crypto.getRandomValues(new Uint8Array(16)));
  const mac = await hmacSha256(pepper, message(salt, password));
  return `${PASSWORD_SCHEME}$${salt}$${bytesToBase64(mac)}`;
}

/** Always performs exactly one HMAC, whatever the input, so timing does not reveal format or account existence. */
export async function verifyPassword(pepper: string, password: string, stored: string): Promise<boolean> {
  const [scheme, saltB64, macB64] = stored.split("$");
  const mac = await hmacSha256(pepper, message(saltB64 ?? "", password));
  if (scheme !== PASSWORD_SCHEME || !saltB64 || !macB64) return false;
  let expected: Uint8Array;
  try { expected = base64ToBytes(macB64); } catch { return false; }
  return timingSafeEqual(mac, expected);
}
