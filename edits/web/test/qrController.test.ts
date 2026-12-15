import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QrController, remainingMs, type QrState } from "../src/lib/qrController";
import type { QrResponse } from "../src/lib/api";

const BASE = 1_000_000_005_000; // = 66,666,667 x 15,000 ms: aligned to a 15 s window boundary
let local: number;
const states: QrState[] = [];

function make(fetchQr: () => Promise<QrResponse>) {
  const c = new QrController({
    fetchQr, now: () => local,
    setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    onState: (s) => states.push(s),
  });
  return c;
}
const resp = (serverNow: number): QrResponse => {
  const iat = Math.floor(serverNow / 15000) * 15000;
  return { token: `tok-${iat}`, issued_at: iat, expires_at: iat + 15000, server_now: serverNow };
};
const last = () => states[states.length - 1]!;

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(BASE); local = BASE; states.length = 0; });
afterEach(() => { vi.useRealTimers(); });

// Advance both the fake timers and our injected local clock.
const advance = async (ms: number) => { local += ms; await vi.advanceTimersByTimeAsync(ms); };

describe("QrController", () => {
  it("fetches initially, then refreshes exactly at the window boundary", async () => {
    const f = vi.fn(async () => resp(BASE + local - BASE + 4000)); // server = local + 4000
    const c = make(f); c.start(); await advance(0);
    expect(f).toHaveBeenCalledTimes(1);
    const s = last(); expect(s.kind).toBe("ready");
    await advance(10_999); expect(f).toHaveBeenCalledTimes(1);      // 1 ms before expiry: no new request
    await advance(1); expect(f).toHaveBeenCalledTimes(2);            // at expiry: next window requested
    c.stop();
  });

  it("does not overlap requests and ignores reload while one is in flight", async () => {
    let resolve!: (r: QrResponse) => void;
    const f = vi.fn(() => new Promise<QrResponse>((r) => { resolve = r; }));
    const c = make(f); c.start(); c.reload(); c.reload(); await advance(0);
    expect(f).toHaveBeenCalledTimes(1);
    resolve(resp(BASE)); await advance(0);
    expect(last().kind).toBe("ready"); c.stop();
  });

  it("never shows a response that is already expired when it arrives (slow network), then recovers", async () => {
    const SKEW = 3000;                                   // server clock = local clock + 3 s
    let calls = 0;
    const f = vi.fn(async () => {
      calls++;
      const generated = resp(local + SKEW);              // server stamps the response now...
      if (calls === 1) local += 16_000;                  // ...but it takes 16 s to arrive (window already over)
      return generated;
    });
    const c = make(f); c.start(); await advance(0);
    const firstToken = resp(BASE + SKEW).token;
    expect(states.some((s) => s.kind === "ready" && s.token === firstToken)).toBe(false); // stale token never displayed
    await advance(300);                                  // fast retry
    const s = last();
    expect(s.kind).toBe("ready");
    if (s.kind === "ready") expect(s.token).not.toBe(firstToken);
    c.stop();
  });

  it("hides the stale QR on network failure and retries with backoff, then recovers", async () => {
    let fail = true;
    const f = vi.fn(async () => { if (fail) throw Object.assign(new Error("x"), { code: "NETWORK" }); return resp(BASE + (local - BASE)); });
    const c = make(f); c.start(); await advance(0);
    expect(last()).toEqual({ kind: "error", code: "NETWORK" });
    await advance(1000); expect(f).toHaveBeenCalledTimes(2);
    await advance(2000); expect(f).toHaveBeenCalledTimes(3);
    fail = false; await advance(4000); expect(last().kind).toBe("ready"); c.stop();
  });

  it("stops refreshing and reports closed when the lecture closes", async () => {
    let n = 0;
    const f = vi.fn(async () => { n++; if (n > 1) throw Object.assign(new Error("closed"), { code: "LECTURE_NOT_OPEN" }); return resp(BASE + (local - BASE)); });
    const c = make(f); c.start(); await advance(0);
    await advance(15_000);
    expect(last()).toEqual({ kind: "closed", code: "LECTURE_NOT_OPEN" });
    const calls = f.mock.calls.length;
    await advance(60_000); expect(f.mock.calls.length).toBe(calls);   // no more polling
  });

  it("cleans up on stop: no timers, late responses are ignored", async () => {
    let resolve!: (r: QrResponse) => void;
    const f = vi.fn(() => new Promise<QrResponse>((r) => { resolve = r; }));
    const c = make(f); c.start(); await advance(0);
    c.stop(); const before = states.length; resolve(resp(BASE)); await advance(0);
    expect(states.length).toBe(before); expect(vi.getTimerCount()).toBe(0);
  });

  it("countdown is derived from server timestamps, so a wrong browser clock cannot extend it", async () => {
    // Browser clock is 10 minutes AHEAD of the server.
    local = BASE + 600_000; vi.setSystemTime(local);
    const c = make(async () => resp(BASE + 4000)); c.start(); await advance(0);
    const s = last(); expect(s.kind).toBe("ready");
    expect(remainingMs(s, local)).toBe(11_000);                       // 15 s window − 4 s elapsed on the SERVER clock
    expect(remainingMs(s, local + 11_000)).toBe(0);
    expect(remainingMs({ kind: "error", code: "NETWORK" }, local)).toBe(0);
    c.stop();
  });
});
