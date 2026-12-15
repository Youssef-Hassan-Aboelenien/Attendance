import { base64UrlToBytes, bytesToBase64Url, utf8 } from "../lib/encoding";
import { hmacSha256, hmacSha256Verify } from "../lib/crypto";

/** Policy constant: a QR token is valid for exactly 15 seconds. Intentionally not configurable. */
export const QR_TTL_MS = 15_000;
export const QR_PREFIX = "ATT1";

export interface QrClaims {
  v: 1;
  lid: string; // lecture id
  iat: number; // issued-at, epoch ms (start of the 15 s window)
  exp: number; // expires-at, epoch ms (exclusive)
  wid: number; // window index = iat / 15000
}

export type QrVerifyResult =
  | { ok: true; claims: QrClaims }
  | { ok: false; code: "QR_MALFORMED" | "QR_BAD_SIGNATURE" | "QR_BAD_DURATION" | "QR_NOT_YET_VALID" | "QR_EXPIRED" };

/** Cheap structural check used by clients and the server before any crypto. */
export const QR_FORMAT = /^ATT1\.[A-Za-z0-9_-]{20,400}\.[A-Za-z0-9_-]{43}$/;

/**
 * Tokens are aligned to fixed 15 s windows of the server clock, so every request inside the same
 * window yields the identical token, and a token can never outlive its window's end.
 *   token = "ATT1." + base64url(JSON claims) + "." + base64url(HMAC-SHA256(secret, "ATT1." + payloadB64))
 */
export async function issueQrToken(secret: string, lectureId: string, nowMs: number): Promise<{ token: string; claims: QrClaims }> {
  const iat = Math.floor(nowMs / QR_TTL_MS) * QR_TTL_MS;
  const claims: QrClaims = { v: 1, lid: lectureId, iat, exp: iat + QR_TTL_MS, wid: iat / QR_TTL_MS };
  const payload = bytesToBase64Url(utf8(JSON.stringify(claims)));
  const sig = bytesToBase64Url(await hmacSha256(secret, `${QR_PREFIX}.${payload}`));
  return { token: `${QR_PREFIX}.${payload}.${sig}`, claims };
}

/** Validity rule (server clock only):  iat <= now < exp  and  exp - iat == 15 000 ms. */
export async function verifyQrToken(secret: string, token: string, nowMs: number): Promise<QrVerifyResult> {
  if (typeof token !== "string" || token.length > 600) return { ok: false, code: "QR_MALFORMED" };
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== QR_PREFIX) return { ok: false, code: "QR_MALFORMED" };
  const [, payload, sig] = parts as [string, string, string];

  let sigBytes: Uint8Array;
  try {
    sigBytes = base64UrlToBytes(sig);
  } catch {
    return { ok: false, code: "QR_MALFORMED" };
  }
  // Signature first: nothing in the payload is trusted until it verifies.
  if (!(await hmacSha256Verify(secret, `${QR_PREFIX}.${payload}`, sigBytes))) return { ok: false, code: "QR_BAD_SIGNATURE" };

  let claims: QrClaims;
  try {
    claims = JSON.parse(new TextDecoder().decode(base64UrlToBytes(payload)));
  } catch {
    return { ok: false, code: "QR_MALFORMED" };
  }
  if (
    !claims || claims.v !== 1 || typeof claims.lid !== "string" ||
    !Number.isSafeInteger(claims.iat) || !Number.isSafeInteger(claims.exp)
  ) return { ok: false, code: "QR_MALFORMED" };

  if (claims.exp - claims.iat !== QR_TTL_MS) return { ok: false, code: "QR_BAD_DURATION" };
  if (nowMs < claims.iat) return { ok: false, code: "QR_NOT_YET_VALID" };
  if (nowMs >= claims.exp) return { ok: false, code: "QR_EXPIRED" };
  return { ok: true, claims };
}
