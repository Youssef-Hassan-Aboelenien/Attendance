# Architecture

```
 Student phone (Flutter, mobile_scanner)            Teacher browser (React + Vite + Tailwind)
        │  HTTPS, Bearer token                              │  HTTPS, HttpOnly cookie
        └──────────────────────┬────────────────────────────┘
                               ▼
                 Cloudflare Worker  (Hono, TypeScript)
        auth ▸ authorization ▸ QR engine ▸ attendance rules ▸ audit ▸ rate limits
                │                                         │
                ▼                                         ▼
        Cloudflare D1 (SQLite)                   Static assets (web/dist)
        users, sessions, courses, lectures,      served by the SAME Worker, so the
        enrollments, devices, attendance,        website and API share one origin
        security_events, …                       (no CORS / cookie headaches)
```
**Rule:** neither client decides anything. The Worker authenticates, authorizes, checks the 15-second token against *its* clock, checks enrollment, device and proof, and writes the result.

## Identity flow: students (no password)
0. Teacher adds university IDs to a course roster → the Worker creates placeholder students (`claimed_at IS NULL`). The student opens the app once: `POST /api/auth/device/challenge` → `mode=claim` → the phone creates a key pair and sends name, department, public key and a signature over the challenge to `POST /api/auth/device/complete` → first claim wins, device bound, session issued. Every later start (or expired session) is `mode=resume`: the phone signs a fresh challenge, nothing is typed. A new phone is `mode=replace` and only possible after a teacher approved the student's replacement request; a teacher can also reset a registration.

## Request flow: one attendance
1. Teacher site `GET /api/teacher/lectures/:id/qr` → Worker checks session, course assignment, lecture `open`, window; returns the token for the current 15 s window + `expires_at` + `server_now`.
2. Site draws it with `qrcode.react`; `QrController` refreshes at expiry (one in-flight request, hides the QR on error/expiry, backoff).
3. Phone scans (`mobile_scanner`), `ScanGate` dedups frames, `QrPayload` checks the format, `DeviceKeys` signs `ATT-PROOF-v1|key_id|user_id|token|nonce`.
4. `POST /api/student/attendance` → Worker: rate limit → verify token → lecture open/window → enrolled → active device & key id → verify ECDSA proof → one D1 batch (`device_nonces` insert + `attendance` insert-or-ignore) → result.
5. Teacher site polls `GET /api/teacher/lectures/:id/attendance` every 5 s (`POLL_MS`).

## Code map
`backend/src`: `index.ts` (app factory, injectable clock) · `routes/*` (HTTP) · `services/*` (attendance rules, access control, audit, rate limit) · `qr/token.ts` (token engine) · `lib/*` (crypto, encoding, CSV, validation, errors) · `auth/*` (sessions, middleware).
`web/src`: `lib/qrController.ts` (pure refresh logic) · `pages/*` · `i18n/*` (English/Arabic, RTL) · `lib/api.ts`.
`mobile/lib`: `core/*` (API, keys, proof, QR parse, scan gate, i18n) · `features/*` (screens).

## Internationalization
Website: dictionary-based `I18nProvider`, toggle button in every header (and on the login page), sets `<html lang dir>`, uses logical Tailwind classes (`ms-/me-/text-start`) so layout mirrors in RTL; backend error **codes** are mapped to localized text. App: same approach with `flutter_localizations` + `Directionality`. The choice persists (localStorage / secure storage). All user data (names, course titles) is stored as UTF‑8 text and displayed verbatim, so Arabic names work end to end (tested in the backend suite, the CSV export and the smoke test); IDs, codes and e‑mail are shown left‑to‑right inside RTL text.
