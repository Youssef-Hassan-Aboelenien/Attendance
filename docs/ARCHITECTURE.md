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
0. Teacher adds university IDs to a course roster → the Worker creates placeholder students (`claimed_at IS NULL`). Rosters can be imported from Excel with optional names, stored separately from the student's eventual account name. On first sign-up, the app previews a recorded roster name and lets the student choose it or enter a corrected name; when no name was imported, the student enters one directly. The app creates its key only after the student confirms. The phone sends the selected name source, department, public key, a stable Android app-installation ID and a signature over the challenge to `POST /api/auth/device/complete` → first claim wins, that installation is bound to the student, and a session is issued. The Worker stores only a hash of the installation ID and rejects attempts to bind it to a different student. The app has no sign-out control and keeps the student ID locked locally. Every later start (or expired session) is `mode=resume`: the phone signs a fresh challenge, nothing is typed. A new phone is `mode=replace` and only possible after a teacher approved the student's replacement request; a teacher can also reset a registration.
   On a replacement request, teachers can inspect linked phone fingerprints. If a student was registered under the wrong ID, a teacher can explicitly approve and unlink one installation; a one-time grant lets that app clear its local ID/key and enter the correct ID. Ordinary replacement approval does not release the installation link. Separately, any teacher can inspect the global linked-device inventory and manually unlink a phone. This performs a full student registration reset: revoke all devices and sessions, clear name/department/claim state, delete attendance history, cancel open replacement requests, and remove all installation links while preserving the institutional ID and course roster. One-time grants let linked apps clear their local identity; the student can then sign up with that roster ID again.
   Course creators (and admins) can permanently delete a course after closing its open lectures; this cascades to its roster, lectures, and attendance. Assigned teachers can delete an individual scheduled or closed lecture; open lectures must be closed first. Both actions are recorded in the security-event log.

## Course rosters and gradebooks
Teachers can import an Excel roster per course. The site finds plausible pairs of numeric student-number and text columns on the same rows without requiring headers, including text containing names or department labels. When more than one pair matches, the teacher must choose using sample values; small sequential number columns are flagged as likely row numbering and deprioritized, not hidden. For a given number column, text-column candidates with more than two fewer matches than the best candidate are filtered as likely exceptions. Imported rows always open in a review screen where the teacher can correct IDs/names, add missing students, remove incorrect rows, and confirm before server changes are made. Short numeric IDs are valid. Imported names are stored separately and do not overwrite a claimed student's account name. The course roster includes each student's live attendance score as lectures attended/total lectures, refreshed every 15 seconds. Course and individual-student Excel exports contain one attendance column per lecture (`L1 Attendance`, `L2 Attendance`, …) using `✔` and `X`, plus one calculated final attendance score in the same attended/total format. They do not include per-lecture score columns. Imports update attendance only; a final score is calculated from course attendance, not edited from Excel. Whole-course and individual-student exports contain only the data worksheet, with no instruction tab.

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
