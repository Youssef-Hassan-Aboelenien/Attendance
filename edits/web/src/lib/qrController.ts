import type { QrResponse } from "./api";

export type QrState =
  | { kind: "loading" }
  | { kind: "ready"; token: string; /** expiry on the LOCAL clock, derived from the server clock offset */ expiresLocal: number; serverExpiresAt: number }
  | { kind: "error"; code: string }
  | { kind: "closed"; code: string };

export interface QrDeps {
  fetchQr: () => Promise<QrResponse>;
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (h: unknown) => void;
  onState: (s: QrState) => void;
}

const CLOSED_CODES = new Set(["LECTURE_NOT_OPEN", "ATTENDANCE_WINDOW_ENDED"]);
const FATAL_CODES = new Set(["SESSION_EXPIRED", "UNAUTHENTICATED", "NOT_COURSE_TEACHER", "FORBIDDEN", "NOT_FOUND", "ACCOUNT_DISABLED"]);

/**
 * Keeps the displayed QR in step with the server's 15 s windows.
 *  - One request at a time (no overlap).
 *  - The countdown is derived from server-provided timestamps (remaining = expires_at - server_now, anchored at request-send time),
 *    so a wrong browser clock only skews the DISPLAY; the backend enforces expiry regardless.
 *  - A response that is already expired on arrival (slow network) is never shown; we immediately re-fetch.
 *  - On errors the stale QR is hidden (state=error) and retried with capped backoff.
 *  - stop() cancels timers and makes any in-flight response a no-op.
 */
export class QrController {
  private timer: unknown = null;
  private inFlight = false;
  private stopped = true;
  private failures = 0;
  private generation = 0;

  constructor(private d: QrDeps) {}

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.failures = 0;
    this.generation++;
    this.d.onState({ kind: "loading" });
    void this.refresh();
  }

  stop(): void {
    this.stopped = true;
    this.generation++;
    if (this.timer !== null) this.d.clearTimer(this.timer);
    this.timer = null;
  }

  /** Explicit reload by the teacher. */
  reload(): void {
    if (this.stopped) return;
    if (this.timer !== null) this.d.clearTimer(this.timer);
    this.timer = null;
    void this.refresh();
  }

  private schedule(ms: number): void {
    if (this.stopped) return;
    if (this.timer !== null) this.d.clearTimer(this.timer);
    this.timer = this.d.setTimer(() => { this.timer = null; void this.refresh(); }, Math.max(0, ms));
  }

  private async refresh(): Promise<void> {
    if (this.stopped || this.inFlight) return;
    this.inFlight = true;
    const gen = this.generation;
    const sentAt = this.d.now();
    try {
      const r = await this.d.fetchQr();
      if (this.stopped || gen !== this.generation) return;
      const received = this.d.now();
      // The server stamped `server_now` somewhere between sentAt and received. Anchoring on sentAt is the
      // conservative choice: network latency can only SHORTEN the displayed lifetime, never extend it.
      const expiresLocal = sentAt + (r.expires_at - r.server_now);
      if (expiresLocal <= received) {                       // arrived already expired: never display it
        this.failures++;
        this.d.onState({ kind: "loading" });
        this.schedule(Math.min(250 * this.failures, 1000));
        return;
      }
      this.failures = 0;
      this.d.onState({ kind: "ready", token: r.token, expiresLocal, serverExpiresAt: r.expires_at });
      this.schedule(expiresLocal - received);               // next window starts exactly at expiry
    } catch (e) {
      if (this.stopped || gen !== this.generation) return;
      const code = (e as { code?: string }).code ?? "NETWORK";
      if (CLOSED_CODES.has(code)) { this.d.onState({ kind: "closed", code }); this.stop(); return; }
      if (FATAL_CODES.has(code)) { this.d.onState({ kind: "error", code }); this.stop(); return; }
      this.failures++;
      this.d.onState({ kind: "error", code });
      this.schedule(Math.min(1000 * 2 ** (this.failures - 1), 5000));
    } finally {
      this.inFlight = false;
    }
  }
}

/** Display helper: remaining whole seconds, never negative; QR must not render once this reaches 0. */
export function remainingMs(state: QrState, now: number): number {
  return state.kind === "ready" ? Math.max(0, state.expiresLocal - now) : 0;
}
