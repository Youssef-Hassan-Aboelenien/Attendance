# Student Attendance System (graduation project)

Teachers show a **rotating QR code** (new code every **15 seconds**, verified against the *server* clock); students scan it with the **Flutter app** using the real camera. The **Cloudflare Worker** is the only authority: it checks the signature, the exact expiry, enrollment, lecture state and the student's registered phone (ECDSA proof), then records attendance once. Everything is available in **English and Arabic (RTL)**, including Arabic student names.

> **Runs on the Cloudflare Workers Free plan** (design checked against the documented limits; real CPU time still has to be confirmed after deploying). **Honest status.** Verified by automated runs in the authoring sandbox: backend (61 tests, strict typecheck), teacher website (11 tests, strict typecheck, production build), and a full HTTP smoke test (teacher self sign-up + login → course → roster → lecture → student sign-up and silent resume → QR → attendance → teacher allows a new phone → duplicate → real 15 s expiry → CSV → close). **Not verified:** the Flutter app (no Flutter SDK or pub.dev access — never compiled, analyzed or run), any real camera, Android build, Play Integrity / App Attest (not implemented), and any real Cloudflare deployment. See "Limitations" at the end and `docs/`.

## 1–2. Features
Teacher website: login/logout, dashboard, course CRUD, enrollment (bulk by student ID, search, pagination), lectures (create/start/close), QR screen with countdown and auto-refresh, live attendance (5 s polling), manual attendance for a lost phone (audited), CSV export (formula-safe), device-replacement review, security events, EN/AR switch.
Student app: one-time sign-up (university ID + name in Arabic or English + department; no password, then automatic sign-in on that phone), dashboard (profile, courses, active lectures, recent attendance, device status), camera QR scanner, attendance history, replacement requests, EN/AR switch. Departments: Computer Science, Mathematics & CS, Chemistry & CS, Physics & CS (more via the admin API); the teacher roster shows and filters by department.
Backend: sessions, role + per-course authorization, signed 15 s QR tokens, device proof-of-possession, replay and duplicate protection, rate limits, audit log, D1 migrations.

## 3. Architecture
See `docs/ARCHITECTURE.md` (diagram and request flow). Phone and browser → HTTPS → one Worker (API + static website) → D1.

## 4–5. Stack and layout
Worker: TypeScript, Hono, zod, D1, WebCrypto. Website: React 19, Vite, Tailwind 4, `qrcode.react`. App: Flutter, `mobile_scanner`, `flutter_secure_storage`, `cryptography`.
```
backend/   Worker, migrations/, scripts/, test/      web/   React site      mobile/   Flutter app      docs/
```
## 6–8. Prerequisites, install, configuration
Node 20+ (22 tested), Git, Flutter ≥3.22 for the app.
```bash
cd backend && npm install && cp .dev.vars.example .dev.vars   # then put DIFFERENT random values (openssl rand -base64 48) in QR_SIGNING_SECRET and CREDENTIAL_PEPPER
cd ../web && npm install
```
## 9. Authentication setup
Opaque server-side sessions (cookie for the site, bearer for the app). **Students** have no password: their university ID must be on a teacher's roster, they sign up once in the app, and the phone's key signs them in afterwards (a new phone needs the teacher's permission, given in person with one button). **Teachers** create their own account on the website with a **username and password** (e.g. `DR_john` / `john12344`) plus the **teacher join code** (`TEACHER_SIGNUP_CODE`, set once at deployment); no administrator is needed. Passwords use a deliberately fast salted+peppered HMAC-SHA-256 so they fit the Free plan's 10 ms CPU limit (trade-offs in `docs/SECURITY.md` §2).
## 10–12. Database
Tables: `departments, users, sessions, courses, course_teachers, enrollments, lectures, devices, device_challenges, device_change_requests, attendance, device_nonces, security_events, rate_limits` (`backend/migrations/0001_initial_schema.sql`).
```bash
cd backend
npm run db:migrate:local                       # creates the local D1 and applies migrations (.wrangler/state)
npx wrangler d1 execute attendance-db --local --command "SELECT name FROM sqlite_master WHERE type='table'"   # inspect
npm run db:reset:local                          # DEV ONLY: wipes local state and re-applies migrations
```
`wrangler.jsonc` ships with a placeholder `database_id`; local commands work with it. Production: `docs/DEPLOYMENT.md`.
## 13–14. Run it
```bash
cd backend && npm run dev          # http://localhost:8787  (API; also serves web/dist if built)
cd web && npm run dev              # http://localhost:5173  (proxies /api to :8787)
```
## 15–18. Flutter, emulator, phone, camera permission
See `mobile/README.md` (`./tool/setup_android.sh`, `flutter run --dart-define=API_BASE_URL=http://10.0.2.2:8787`, real-phone steps, camera-permission troubleshooting: Settings → Apps → Attendance → Permissions → Camera).
## 19. Development accounts
No demo accounts are seeded. Put a dev join code in `backend/.dev.vars` (`TEACHER_SIGNUP_CODE=...`, see `.dev.vars.example`), open the website, choose **New teacher? Create an account**, and sign up. Students are not seeded either: the teacher adds their IDs to a course and they sign up in the app (the smoke test signs up its own teacher and student `20240001` / يوسف حسن).
## 20–23. Demo flow (teacher website)
1. Create your teacher account (username + password + join code) or sign in → **Courses** → create a course (code + name; Arabic is fine) → open it.
2. **Add students to the roster** by university ID: `20240001, 20240002` (they show as "Not signed up yet" until they sign up in the app; filter by department; **Reset registration** if someone claimed an ID wrongly).
3. Create a lecture (title, times, attendance window) → open it → **Start lecture**.
4. The QR appears with a countdown bar. A new code is requested exactly when the 15 s window ends; while a request is slow/failing the QR is hidden, never shown stale.
5. **15-second rule:** token valid iff `issued_at ≤ server_now < expires_at` and `expires_at − issued_at = 15 s`; no grace period. A photo scanned later is rejected with "QR code expired".
6. Lost phone? Use **Mark present manually** (open lectures only; audit-logged). **Close lecture** stops all new attendance.
## 24. Device registration and replacement
Student app first run → enter university ID, name and department (creates a key pair on the phone; only the public key is sent). One active phone per student. New or repaired phone: the student tells the teacher in person and the teacher presses **Allow new phone** next to the student in the course roster (old phone revoked immediately) → the student signs in on the new phone with their ID. Alternatively the student sends a replacement request from the sign-in screen and the teacher approves it under **Device requests**.
## 25. Tests
```bash
cd backend && npm run typecheck && npm test       # 61 tests (incl. the Free-plan query-budget guard)
cd web && npm run typecheck && npm test           # 11 tests
cd backend && npm run db:reset:local && npm run dev   # terminal 1
cd backend && npm run smoke                       # terminal 2 (needs web/dist built to also check the site)
cd mobile && flutter test                         # NOT run in authoring environment
```
`docs/TESTING.md` lists what each suite covers.
## 26–27. Build
`cd web && npm run build` → `web/dist`. Android: `cd mobile && flutter build apk --release --dart-define=API_BASE_URL=https://<worker-url>` (not run here).
## 28–33. Cloudflare deployment
`docs/DEPLOYMENT.md` (create D1, migrations, secrets, `wrangler deploy`, teacher join code, verification).
## 34. Troubleshooting
* *Error 1102 / "exceeded CPU" after deploying* → tell me which endpoint (Worker CPU-time metric); every endpoint was designed to be far below the Free plan's 10 ms. · *429 / Error 1027* → the 100 000 requests/day Free limit; raise `POLL_MS` in `web/src/pages/LectureLive.tsx`. · *403 CSRF_REJECTED* → website must send `X-Requested-With` and be on the same origin. · *App can't reach the server on the emulator* → use `10.0.2.2` and a debug cleartext manifest, or https. · *Camera black / denied* → grant permission in Android settings; the app shows instructions. · *QR says expired* → scan the code currently displayed; phone and server clocks don't matter, but network delay does (≤ a few hundred ms is fine). · *Port 8787 busy* → stop old `wrangler dev`.
## 35–36. Security and attestation
`docs/SECURITY.md`. Rotating QR codes + device binding deter casual fraud but **cannot guarantee physical presence or stop live QR relaying**. Play Integrity / App Attest are **not implemented** (they need a Google Cloud project / Apple developer account and a physical device); devices are recorded as unattested.
## 37. Costs and limits
Designed for the **Free** plan; nothing here requires a paid plan. Limits used (from Cloudflare docs): Workers 100 000 requests/day, 10 ms CPU/request, 50 D1 queries/invocation; D1 5 M rows read, 100 k rows written per day, 5 GB. One open teacher screen costs ≈ 960 requests/hour (5 s polling + 15 s QR refresh). Details in `docs/SECURITY.md` §11.
## 38. Backup and recovery
D1 Time Travel (7 days Free / 30 days Paid) and `wrangler d1 export` — see `docs/DEPLOYMENT.md` §9.
## 39. Future improvements
Play Integrity / App Attest verification; hardware-backed keys; e-mail password reset; an admin screen; WebSocket/Durable Object live updates; Playwright end-to-end tests; iOS build; Argon2id via a vetted WASM module if verified on Workers.

## Limitations (summary)
Flutter app unbuilt/untested here · no real camera test · no attestation · real Free-plan CPU time not measured outside Cloudflare · no real deployment performed · no e-mail password reset (a forgotten teacher password needs the optional admin) · fast password hash (see SECURITY §2) · a university ID is not secret (see `docs/SECURITY.md`) · Arabic department names were written by me — please confirm them.
