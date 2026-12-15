import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "../src/lib/credentials";

const PEPPER = "unit-pepper-unit-pepper-unit-pepper-1234";

describe("teacher passwords (fast keyed hash)", () => {
  it("verify with the right pepper; reject wrong password, wrong pepper and garbage hashes", async () => {
    const h = await hashPassword(PEPPER, "john12344");
    expect(h.startsWith("pw1$")).toBe(true);
    expect(h).not.toContain("john12344");
    expect(await verifyPassword(PEPPER, "john12344", h)).toBe(true);
    expect(await verifyPassword(PEPPER, "john12345", h)).toBe(false);
    expect(await verifyPassword(PEPPER, "JOHN12344", h)).toBe(false); // case-sensitive
    expect(await verifyPassword("another-pepper-another-pepper-12345", "john12344", h)).toBe(false);
    for (const bad of ["", "x", "pbkdf2-sha256$1$a$b", "pw1$$", "pw1$a$%%%"]) expect(await verifyPassword(PEPPER, "john12344", bad)).toBe(false);
  });
  it("supports Arabic and spaces in passwords", async () => {
    const h = await hashPassword(PEPPER, "كلمة سر 123");
    expect(await verifyPassword(PEPPER, "كلمة سر 123", h)).toBe(true);
    expect(await verifyPassword(PEPPER, "كلمة سر 124", h)).toBe(false);
  });
  it("same password hashes differently each time (random salt)", async () => {
    expect(await hashPassword(PEPPER, "john12344")).not.toBe(await hashPassword(PEPPER, "john12344"));
  });
  it("verification is cheap: far below the 10 ms/request Free-plan CPU budget", async () => {
    const h = await hashPassword(PEPPER, "john12344");
    const t0 = performance.now();
    for (let i = 0; i < 200; i++) await verifyPassword(PEPPER, "john12344", h);
    const perCall = (performance.now() - t0) / 200;
    console.log(`password verify: ${perCall.toFixed(3)} ms per call (wall clock, local runtime)`);
    expect(perCall).toBeLessThan(3); // PBKDF2 at 100k iterations measured ~43 ms
  });
});
