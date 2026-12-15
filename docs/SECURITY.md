# Security design

## 1. Threat model
| Threat | Mitigation | Residual risk |
|---|---|---|
| Student scans a **screenshot/photo** of the QR later | token valid for exactly 15 s of the **server** clock (`iat ≤ now < exp`, no grace) | A friend can relay a live photo within seconds |
| Student forges/edits a token | HMAC-SHA-256 over the payload with a secret that exists only in the Worker | Secret leak (see §8) |
| Student marks a friend present from their own phone | one-active-device policy + ECDSA proof per request tied to the authenticated user | A student can hand over an unlocked phone |
| Student uses a second phone | only the registered key is accepted; a new device needs teacher approval | – |
| Someone signs up with another student's university ID | the ID must already be on a teacher's roster; first claim wins atomically; one active phone per ID; a teacher can reset a hijacked registration (audited, shown as "not signed up yet") | A university ID is **not a secret**: a classmate who signs up *before* the real student can claim it until a teacher notices and resets it. Teachers should check names on the roster |
| Lost phone | teacher approves replacement (old key revoked atomically) or marks attendance manually (audited) | – |
| A student creates a teacher account | teacher sign-up needs the join code (§2) | Join code leak |
| Teacher/other teacher abuses access | server-side per-course authorization on every route; manual marks audited | Malicious assigned teacher |
| Brute force / enumeration | login rate limits per IP-hash and per username, generic errors, equal-work dummy verification, salted+peppered hash | Weak passwords can still be guessed online slowly, or offline if database **and** pepper leak (see §2) |
| XSS/CSRF | React escaping, HttpOnly+SameSite=Strict cookie, Origin + `X-Requested-With` check, CORS allow-list, `secureHeaders` | – |
| Spreadsheet injection | CSV cells starting `= + - @ TAB CR` are prefixed with `'` | – |

**Honest limits:** rotating QR codes and device binding make *casual* fraud harder. They **cannot guarantee physical presence** and **cannot stop live QR relaying** (someone in the room sending the current code to a remote friend whose registered phone then scans it) nor a student lending their unlocked phone and password.

## 2. Authentication & authorization
Opaque random session tokens (`ats_` + 256 bits); only their SHA-256 is stored (`sessions.id`). Roles: `student`, `teacher`, `admin`. Every protected route runs `requireAuth(roles…)` which re-reads user status from D1 each request, then resource checks (`assertCourseManager`, `getManagedLecture`, per-student scoping by session id). IDs in request bodies are never identity.

**Students have no password at all.** Identity = a university ID that a teacher put on a roster + a key pair that lives on the phone (§4). Teachers and admins use the codes below.

**Teachers choose their own username and password** and create their own account on the website (`POST /auth/teacher-signup`); no administrator has to do anything. Stored as `pw1$salt$HMAC-SHA-256(CREDENTIAL_PEPPER, "PW1|salt|password")`: a **deliberately fast** keyed hash (a safe PBKDF2 setting measured ≈43 ms locally versus the Free plan's 10 ms CPU limit; one HMAC is a small fraction of a millisecond, see `credentials.test.ts`). Passwords: 8–128 characters, any script, case-sensitive, must differ from the username; usernames are unique case-insensitively.
*Honest trade-off of the fast hash:* per-user random salts and the secret pepper (which lives only in the Worker, never in D1) mean a stolen database alone cannot be attacked offline, but if **both** the database **and** the pepper leak, weak passwords such as `john12344` can be guessed quickly. Online guessing is limited by rate limits (30 / 15 min per IP-hash, 8 / 15 min per username) and generic errors. Teachers should pick long, unique passwords. A slower hash (PBKDF2/Argon2id) would need the Workers Paid plan's CPU allowance.
**Who can become a teacher?** Sign-up is open to the internet, so it is gated by a **teacher join code**: the Worker secret `TEACHER_SIGNUP_CODE`, set once at deployment and given by the university to its teachers. Without it (unset/empty/shorter than 8 characters) teacher sign-up is **disabled**. This matters: a teacher can add any ID to their own course roster and approve new phones for its students, so if students could create teacher accounts they could take over classmates' registrations. Residual risk: anyone who learns the join code can create a teacher account; rotate it (`wrangler secret put TEACHER_SIGNUP_CODE`) if it leaks (existing teachers are unaffected). Sign-up is limited to 10 attempts per IP-hash per hour and wrong codes are logged (`teacher_signup_bad_code`). Teachers can only see and change courses they created; a teacher who adds a student's ID to their own course can see that student's name/department and approve a new phone for them (see §4) — that is inherent to the "teacher decides" model.

**Password change / recovery:** a signed-in teacher changes their password with `POST /auth/change-password` (all other sessions are revoked). There is **no e-mail reset**, so a forgotten password needs the optional admin role (`POST /admin/users/:id/reset-password`) or direct database access. Creating an admin is optional (`scripts/create-admin-sql.mjs`); nothing else needs one.

**First accounts:** none are shipped and none are needed: set `TEACHER_SIGNUP_CODE` and the first teacher signs up on the website. Local dev: `.dev.vars` contains a dev join code; the smoke test signs up its own teacher.

## 3. QR signing and expiry
`token = "ATT1." + base64url({v:1,lid,iat,exp,wid}) + "." + base64url(HMAC-SHA256(secret, "ATT1."+payload))`. Windows are aligned to multiples of 15 000 ms, so all requests in a window return the **same** token and a token can never outlive its window. Verification order: size/shape → signature (constant-time via WebCrypto) → claims → `exp-iat == 15000` → `iat ≤ now < exp` using the Worker clock. The browser countdown is display-only; the controller anchors it at request-send time so latency can only shorten it.

## 4. Student sign-up, device proof and replacement
Phone generates an ECDSA P-256 key pair; only the public key (SPKI) is sent. **Sign-up (`claim`)**: a teacher's roster upload creates a placeholder for the university ID; the student enters ID, name (Arabic or English) and department in the app; a server challenge (5 min, single use, consumed whatever the outcome) is signed with `ATT-ENROLL-v1|uid|public_key|challenge` to prove possession, and an atomic `UPDATE … WHERE claimed_at IS NULL` makes the first claim win. **Later starts (`resume`)**: the phone signs `ATT-RESUME-v1|uid|challenge`; nothing is retyped. Sign-in endpoints are public, so they are rate-limited per IP-hash (600/15 min, sized for a campus NAT) and per ID (20/15 min) and an unknown ID returns `NOT_ON_ROSTER`; this does reveal whether an ID is on *some* roster (accepted: IDs are not secret). Each attendance request carries `signature` over `ATT-PROOF-v1|key_id|user_id|token|nonce`; the server recomputes `key_id` from the stored key, verifies the signature, and inserts `(device_id, nonce)` (primary key) in the same D1 batch as the attendance row so a proof cannot be replayed. A partial unique index enforces **one active device per student** in the database. Replacement: the student (even without a working phone, via the public `replacement-request`) asks → a teacher of the student's course approves → approval **atomically** revokes the old device and its sessions and enables exactly one new enrollment (`approved` → `completed`). A silent session refresh on the old phone never enrolls a key. **In person:** a teacher of the student's course can press *Allow new phone* (`POST /teacher/courses/:id/students/:studentId/allow-new-phone`): the old phone is revoked and signed out at once and exactly one new phone may then sign in with the student's ID (`new_phone_allowed` event). No request from the student is needed. A teacher can also reset a registration outright (`registration_reset` event).

## 5. Replay & uniqueness
Token is *not* consumed (many students share it). Uniqueness is `UNIQUE(student_id, lecture_id)` + `ON CONFLICT DO NOTHING`; concurrent submissions yield one row (tested with 8 parallel requests). Duplicates return `409 ALREADY_RECORDED`.

## 6. Database integrity
Foreign keys (enforced — tested), CHECK constraints, unique indexes, UTC epoch-ms timestamps, D1 `batch()` transactions for attendance, approvals and registrations. No plaintext passwords, private keys or signing secrets in D1. Rate-limit counters and nonces are purged by the cron handler `scheduled()` (add a cron trigger, see DEPLOYMENT.md).

## 7. Rate limiting & audit
Fixed-window counters in D1: login (30/15 min/IP-hash, 8/15 min/identifier), attendance (20/min per user and per device), QR (120/min/teacher), device challenge/registration, password changes and teacher sign-up. `security_events` records logins, rejections, device and lecture events, manual marks; never tokens or passwords (tested).

## 8. Secret management
`QR_SIGNING_SECRET`, `CREDENTIAL_PEPPER` and `TEACHER_SIGNUP_CODE` are Worker secrets (`wrangler secret put`), `.dev.vars` locally (git-ignored). They must be different values. Rotation: set a new secret → all outstanding tokens become invalid within ≤15 s (acceptable by design). Rotating `CREDENTIAL_PEPPER` invalidates all teacher passwords (each teacher needs a reset). No secret is in either client.

## 9. Attestation
**Not implemented.** Play Integrity (Android) and App Attest (iOS) require a Google Cloud project/Play Console app, signing configuration, or an Apple developer account and physical-device testing, none available here. Devices are stored with `attestation_provider='none', attestation_verified=0`. The Flutter private key lives in Keystore-protected encrypted storage, **not** hardware-resident, so a rooted phone could extract it. Treat device binding as a deterrent, not proof of a genuine device. The schema has columns ready for verified attestation metadata.

## 10. Known limitations
Flutter app not compiled/run in the authoring environment; no iOS build; no e-mail recovery; fast keyed-HMAC password hashing for teachers (see §2); a university ID is not secret, so student sign-up relies on roster gating, first-claim-wins and teacher oversight rather than a secret; live QR relay possible; fixed-window rate limiting allows short bursts at window edges; D1 is single-region primary so write races are serialized per database but not tested at scale.

## 11. Workers Free plan fit (verified against Cloudflare docs; CPU not measurable locally)
Limits used: 100 000 requests/day, **10 ms CPU/request**, **50 D1 queries/invocation**; D1 5 M rows read/day, 100 k rows written/day, 5 GB. Mitigations in code: password HMAC instead of PBKDF2; set-based bulk enrollment (constant query count, max 200 ids/request); every main endpoint uses ≤ 9 D1 queries (guarded by `test/freeplan.test.ts`, budget 25); live table polls every 5 s (`POLL_MS`), QR refresh every 15 s. Rough load: one open teacher screen ≈ 720 + 240 = ~960 requests/hour, so ~100 screen-hours/day fit under 100 k requests. **Not verified:** actual CPU time per request on Cloudflare (local runtimes don't enforce it). After deploying check the Worker's CPU-time metrics (dashboard → Observability / `wrangler tail`); if any endpoint approaches 10 ms, report it.
