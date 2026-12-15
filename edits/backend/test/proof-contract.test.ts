import { describe, expect, it } from "vitest";
import { attendanceProofMessage, enrollmentProofMessage, resumeProofMessage, verifyEcdsaSignature, derToP1363 } from "../src/lib/deviceProof";
import { bytesToBase64 } from "../src/lib/encoding";

// These literals are duplicated in mobile/lib/core/proof.dart and mobile/lib/core/device_keys.dart.
// If this test must change, the Flutter app must change with it.
const DART_SPKI_PREFIX = [0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00, 0x04];

describe("phone <-> server contract", () => {
  it("canonical proof strings are exactly what the Flutter app builds", () => {
    expect(attendanceProofMessage({ keyId: "k", userId: "u", token: "ATT1.x.y", nonce: "n" })).toBe("ATT-PROOF-v1|k|u|ATT1.x.y|n");
    expect(enrollmentProofMessage({ universityId: "AbC123", publicKey: "pk", challenge: "c" })).toBe("ATT-ENROLL-v1|abc123|pk|c"); // id is lower-cased
    expect(resumeProofMessage({ universityId: "AbC123", challenge: "c" })).toBe("ATT-RESUME-v1|abc123|c");
  });

  it("the SPKI prefix hard-coded in the Dart app matches a real P-256 SPKI export", async () => {
    const kp = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const spki = new Uint8Array((await crypto.subtle.exportKey("spki", kp.publicKey)) as ArrayBuffer);
    expect(spki.length).toBe(91);
    expect(Array.from(spki.slice(0, 27))).toEqual(DART_SPKI_PREFIX);
    // A key rebuilt the way the Dart app builds it (prefix + X + Y) is accepted by the server.
    const x = spki.slice(27, 59), y = spki.slice(59, 91);
    const rebuilt = new Uint8Array([...DART_SPKI_PREFIX, ...x, ...y]);
    const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, kp.privateKey, new TextEncoder().encode("m")));
    expect(await verifyEcdsaSignature(bytesToBase64(rebuilt), "m", bytesToBase64(sig))).toBe(true);
  });

  it("accepts both raw r||s and DER-encoded signatures (whichever the mobile crypto library emits)", async () => {
    const kp = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const spki = bytesToBase64(new Uint8Array((await crypto.subtle.exportKey("spki", kp.publicKey)) as ArrayBuffer));
    const raw = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, kp.privateKey, new TextEncoder().encode("msg")));
    const enc = (b: Uint8Array) => { let i = 0; while (i < b.length - 1 && b[i] === 0) i++; let v = Array.from(b.slice(i)); if ((v[0] as number) & 0x80) v = [0, ...v]; return [0x02, v.length, ...v]; };
    const body = [...enc(raw.slice(0, 32)), ...enc(raw.slice(32))];
    const der = new Uint8Array([0x30, body.length, ...body]);
    expect(Array.from(derToP1363(der))).toEqual(Array.from(raw));
    expect(await verifyEcdsaSignature(spki, "msg", bytesToBase64(der))).toBe(true);
    expect(await verifyEcdsaSignature(spki, "other", bytesToBase64(der))).toBe(false);
  });
});
