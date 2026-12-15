import { base64ToBytes } from "./encoding";
import { sha256Hex } from "./crypto";

/** ECDSA P-256 public keys are exchanged as base64 SPKI DER. */
export async function computeKeyId(publicKeyB64: string): Promise<string> {
  return sha256Hex(base64ToBytes(publicKeyB64));
}

/**
 * Canonical message the phone signs when submitting attendance. It binds the proof to the
 * authenticated student, the registered key, the exact QR token being submitted and a one-time nonce.
 * Because the token itself expires after 15 s (server clock), a captured proof is useless afterwards;
 * the nonce additionally prevents replay inside the window.
 */
export function attendanceProofMessage(p: { keyId: string; userId: string; token: string; nonce: string }): string {
  return ["ATT-PROOF-v1", p.keyId, p.userId, p.token, p.nonce].join("|");
}

/** Signed by a NEW key at sign-up / phone replacement. `universityId` is lower-cased by both sides. */
export function enrollmentProofMessage(p: { universityId: string; publicKey: string; challenge: string }): string {
  return ["ATT-ENROLL-v1", p.universityId.toLowerCase(), p.publicKey, p.challenge].join("|");
}

/** Signed by the ALREADY-REGISTERED key to get a fresh session (e.g. after the stored session expired). */
export function resumeProofMessage(p: { universityId: string; challenge: string }): string {
  return ["ATT-RESUME-v1", p.universityId.toLowerCase(), p.challenge].join("|");
}

/** Convert an ASN.1 DER ECDSA signature to the IEEE P1363 (r||s) form WebCrypto expects. */
export function derToP1363(der: Uint8Array, size = 32): Uint8Array {
  let i = 0;
  if (der[i++] !== 0x30) throw new Error("bad DER");
  let len = der[i++] as number;
  if (len & 0x80) {
    const n = len & 0x7f;
    len = 0;
    for (let k = 0; k < n; k++) len = (len << 8) | (der[i++] as number);
  }
  const readInt = (): Uint8Array => {
    if (der[i++] !== 0x02) throw new Error("bad DER int");
    const l = der[i++] as number;
    let v = der.slice(i, i + l);
    i += l;
    while (v.length > size && v[0] === 0) v = v.slice(1);
    if (v.length > size) throw new Error("bad DER int size");
    const out = new Uint8Array(size);
    out.set(v, size - v.length);
    return out;
  };
  const r = readInt();
  const s = readInt();
  const out = new Uint8Array(size * 2);
  out.set(r, 0);
  out.set(s, size);
  return out;
}

export async function verifyEcdsaSignature(publicKeyB64: string, message: string, signatureB64: string): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey("spki", base64ToBytes(publicKeyB64), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    let sig = base64ToBytes(signatureB64);
    if (sig.length !== 64) sig = derToP1363(sig); // accept DER-encoded signatures from mobile crypto libraries
    return await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, sig, new TextEncoder().encode(message));
  } catch {
    return false;
  }
}

export async function isValidP256PublicKey(publicKeyB64: string): Promise<boolean> {
  try {
    await crypto.subtle.importKey("spki", base64ToBytes(publicKeyB64), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    return true;
  } catch {
    return false;
  }
}
