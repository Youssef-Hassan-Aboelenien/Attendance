import { describe, expect, it } from "vitest";
import { QR_FORMAT, QR_TTL_MS, issueQrToken, verifyQrToken } from "../src/qr/token";
import { bytesToBase64Url, utf8 } from "../src/lib/encoding";
import { hmacSha256 } from "../src/lib/crypto";

const S = "unit-secret-unit-secret-unit-secret-1234";
const T = Date.UTC(2026, 9, 23, 10, 0, 0);

describe("QR token (pure, injected clock)", () => {
  it("accepts a valid token and matches the public format", async () => {
    const { token } = await issueQrToken(S, "lec-1", T + 4000);
    expect(QR_FORMAT.test(token)).toBe(true);
    const r = await verifyQrToken(S, token, T + 4000);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.claims.exp - r.claims.iat).toBe(15_000);
  });
  it("is valid at iat and at exp-1 ms, rejected exactly at exp (no grace)", async () => {
    const { token } = await issueQrToken(S, "lec-1", T);
    expect((await verifyQrToken(S, token, T)).ok).toBe(true);
    expect((await verifyQrToken(S, token, T + QR_TTL_MS - 1)).ok).toBe(true);
    const at = await verifyQrToken(S, token, T + QR_TTL_MS);
    expect(at).toEqual({ ok: false, code: "QR_EXPIRED" });
  });
  it("a token issued late in a window still expires at the window end", async () => {
    const { token, claims } = await issueQrToken(S, "lec-1", T + 14_900);
    expect(claims.exp).toBe(T + 15_000);
    expect((await verifyQrToken(S, token, T + 15_000)).ok).toBe(false);
  });
  it("same window gives identical tokens; next window differs and old one is rejected", async () => {
    const a = await issueQrToken(S, "lec-1", T + 1);
    const b = await issueQrToken(S, "lec-1", T + 14_000);
    const c = await issueQrToken(S, "lec-1", T + 15_000);
    expect(a.token).toBe(b.token);
    expect(c.token).not.toBe(a.token);
    expect((await verifyQrToken(S, a.token, T + 15_001)).ok).toBe(false);
  });
  it("rejects a not-yet-valid token", async () => {
    const { token } = await issueQrToken(S, "lec-1", T + 15_000);
    expect(await verifyQrToken(S, token, T + 14_999)).toEqual({ ok: false, code: "QR_NOT_YET_VALID" });
  });
  it("rejects modified payload, bad signature, wrong secret and garbage", async () => {
    const { token } = await issueQrToken(S, "lec-1", T);
    const [p, payload, sig] = token.split(".");
    const forged = bytesToBase64Url(utf8(JSON.stringify({ v: 1, lid: "lec-2", iat: T, exp: T + 15_000, wid: T / 15000 })));
    expect(await verifyQrToken(S, `${p}.${forged}.${sig}`, T)).toEqual({ ok: false, code: "QR_BAD_SIGNATURE" });
    expect(await verifyQrToken(S, `${p}.${payload}.${"A".repeat(43)}`, T)).toEqual({ ok: false, code: "QR_BAD_SIGNATURE" });
    expect(await verifyQrToken("another-secret-another-secret-12345", token, T)).toEqual({ ok: false, code: "QR_BAD_SIGNATURE" });
    for (const g of ["", "x", "ATT1.a", "ATT1.a.b.c", "ATT2.a.b", "ATT1.!!!.@@@"]) expect((await verifyQrToken(S, g, T)).ok).toBe(false);
  });
  it("rejects a correctly SIGNED token whose duration is not 15 s", async () => {
    const claims = { v: 1, lid: "lec-1", iat: T, exp: T + 60_000, wid: 0 };
    const payload = bytesToBase64Url(utf8(JSON.stringify(claims)));
    const sig = bytesToBase64Url(await hmacSha256(S, `ATT1.${payload}`));
    expect(await verifyQrToken(S, `ATT1.${payload}.${sig}`, T)).toEqual({ ok: false, code: "QR_BAD_DURATION" });
  });
});
