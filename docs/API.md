# REST API

Base path `/api`. All bodies are JSON (UTF-8, so Arabic text works everywhere). Success: `{"data": …}`. Failure: `{"error": {"code", "message", "details?"}}`.
Clients should switch on `error.code` (stable) and show their own localized text; `message` is English and for developers.
Every `/api/*` response carries `Cache-Control: no-store`. Times are Unix epoch **milliseconds, UTC**.

## Authentication
* **Website (teacher/admin):** teachers create their own account with `POST /auth/teacher-signup` (below), then `POST /auth/login` with `client:"web"` sets an `att_session` cookie (`HttpOnly; SameSite=Strict; Path=/api; Secure` in production). Mutating requests must also send `X-Requested-With: attendance-web` and a same-origin (or allow-listed) `Origin`, otherwise `403 CSRF_REJECTED`.
* **Mobile (student):** no password. A student signs up once with university ID + name + department and proves possession of a phone-held key (`/auth/device/*` below); the response is `{token, expires_at}`; send `Authorization: Bearer <token>`. Sessions: web 12 h, mobile 180 days; stored server-side as SHA-256 hashes, revocable. When a session expires the app silently signs in again with its key.
* Accounts are re-checked on **every** request (disabled → `403 ACCOUNT_DISABLED`; revoked/expired → `401 SESSION_EXPIRED`).

## Auth endpoints
| Method & path | Auth | Notes |
|---|---|---|
| `POST /auth/teacher-signup` `{username, name, password, join_code}` | – | Teacher creates their own account; sets the session cookie like login. `username` 3–40 chars starting with a letter (`DR_john`; unique, case-insensitive → `409 USERNAME_TAKEN`), `password` 8–128 chars. `403 INVALID_JOIN_CODE`, `403 SIGNUP_DISABLED` (no `TEACHER_SIGNUP_CODE` configured), `400 WEAK_PASSWORD`, 10/h per IP-hash |
| `POST /auth/login` `{username, password, client:"web"}` | – | Teachers/admins only. Generic `401 INVALID_CREDENTIALS`; rate-limited (`429 RATE_LIMITED`, `Retry-After`). Student IDs cannot sign in here. |
| `POST /auth/change-password` `{current_password, new_password}` | teacher/admin | revokes all other sessions |
| `GET /departments` | – | `[{code, name_en, name_ar}]` — `cs`, `math_cs`, `chem_cs`, `phys_cs` are seeded |
| `POST /auth/device/challenge` `{university_id}` | – | `{challenge, mode, expires_at, name, roster_name}`; `roster_name` is returned only for a first claim. `mode` = `claim` (first sign-up), `resume` (registered phone) or `replace` (teacher approved a new phone). Errors: `404 NOT_ON_ROSTER`, `409 REPLACEMENT_PENDING`, `409 REPLACEMENT_NOT_APPROVED` |
| `POST /auth/device/complete` `{university_id, challenge, signature, name?, name_source?, department?, public_key?, platform?}` | – | `claim`: needs `name` when `name_source:"entered"` (or omitted), `department`, `public_key`, `platform`; use `name_source:"roster"` to apply the stored roster name. Signature over `ATT-ENROLL-v1\|uid_lower\|public_key\|challenge`. `resume`: only `signature` over `ATT-RESUME-v1\|uid_lower\|challenge` (sending a `public_key` → `409 DEVICE_ALREADY_REGISTERED`). `replace`: new `public_key` + enroll signature. `201 {token, expires_at, user, mode}`. Other errors: `400 NAME_REQUIRED \| DEPARTMENT_REQUIRED \| INVALID_DEPARTMENT \| CHALLENGE_INVALID`, `403 DEVICE_PROOF_INVALID`. Rate-limited per IP-hash and per ID. |
| `POST /auth/device/replacement-request` `{university_id, reason}` | – | Lost/broken phone: creates a **pending** request for a teacher to approve (`409 REQUEST_OPEN`, `409 NOT_REGISTERED`, 3/h per ID) |
| `GET /auth/me` | any | `{user, session}` |
| `POST /auth/logout` / `POST /auth/logout-all` | any | revokes current / all sessions |
| `POST /auth/refresh` | any | rotates the session token |

## Student endpoints (`role=student`; identity always comes from the session)
| Endpoint | Description |
|---|---|
| `GET /student/profile` | own profile incl. `department {code,name_en,name_ar}` |
| `GET /student/courses` | enrolled courses |
| `GET /student/lectures` | open / upcoming lectures of enrolled courses, with `attended` |
| `GET /student/attendance` | own attendance history |
| `POST /student/attendance` `{token, nonce, signature, key_id}` | submit a scanned QR. `201 {attendance_id, marked_at}` |
| `GET /student/device` | `{device, requests}` |
| `POST /student/device/change-requests` `{reason}` | ask for replacement while still signed in |

### Attendance error codes
`400 QR_MALFORMED | QR_BAD_SIGNATURE | QR_BAD_DURATION | QR_NOT_YET_VALID` · `410 QR_EXPIRED` · `404 LECTURE_NOT_FOUND` · `409 LECTURE_CLOSED | ATTENDANCE_WINDOW_ENDED | ALREADY_RECORDED | PROOF_REPLAYED` · `403 NOT_ENROLLED | DEVICE_NOT_REGISTERED | DEVICE_NOT_AUTHORIZED | DEVICE_PROOF_INVALID` · `429 RATE_LIMITED`.

Example:
```http
POST /api/student/attendance
Authorization: Bearer ats_…
{"token":"ATT1.eyJ2IjoxLC…​.q1w2…","nonce":"Zk3…(16-64 url-safe chars)","signature":"<base64 ECDSA over ATT-PROOF-v1|key_id|user_id|token|nonce>","key_id":"<64 hex>"}
→ 201 {"data":{"attendance_id":"…","lecture_id":"…","marked_at":1792783600000,"already_recorded":false}}
→ 410 {"error":{"code":"QR_EXPIRED","message":"This QR code has expired. Scan the code currently shown on the screen."}}
```

## Teacher endpoints (`role=teacher|admin`; teachers only see courses they are assigned to → `403 NOT_COURSE_TEACHER`)
| Endpoint | Description |
|---|---|
| `GET /teacher/dashboard` | courses+counts, active lectures, recent lectures, pending device requests |
| `GET /teacher/courses?page&page_size&search` · `POST /teacher/courses` `{code,name,description}` · `GET/PUT /teacher/courses/:id` | course management (`409 COURSE_EXISTS`) |
| `GET /teacher/courses/:id/students?page&search&department=<code>` | roster with `claimed` (0 = has not signed up yet), `department_code/_en/_ar` |
| `POST /teacher/courses/:id/enrollments` `{institutional_ids[]}` or `{students:[{institutional_id,name?}]}` | idempotent enroll, max **200 IDs** per request (set-based, constant query count); student IDs may be 1–40 letters, digits, `.`, `_` or `-` and are case-insensitive. Optional names are stored as teacher-recorded roster names for unclaimed students. Unknown IDs become **roster placeholders** the student later claims by signing up → `{enrolled[], created_placeholders[], named_students?, not_found[]}` (`not_found` = malformed IDs) |
| `GET /teacher/courses/:id/gradebook` | course, enrolled students, lectures, attendance and scores for workbook export; workbook attendance displays `TRUE`/`FALSE` and total score is earned/max summed across recorded lecture scores |
| `POST /teacher/courses/:id/gradebook/import` `{entries:[{student_id,lecture_id,attendance?:"present"\|"absent",score?:{points,max_points}\|null}]}` | reconcile attendance and scores for enrolled students and lectures in this course; blank fields are unchanged and `score:null` clears a score. Maximum 25,000 entries per import; audited |
| `POST /teacher/courses/:id/students/:studentId/allow-new-phone` | student told the teacher in person that their phone broke: revokes the old phone and sessions now and allows exactly one new phone to sign in with the ID (`409 NOT_REGISTERED` if the student never signed up). Audited |
| `POST /teacher/courses/:id/students/:studentId/reset-registration` | un-claims the ID (revokes device + sessions, clears name/department) so the real owner can sign up again; audited |
| `DELETE /teacher/courses/:id/enrollments/:studentId` | remove |
| `GET/POST /teacher/courses/:id/lectures` | list / create `{title, scheduled_start, scheduled_end, attendance_window_minutes}` |
| `GET /teacher/lectures/:id` | detail + counts + `server_now` |
| `POST /teacher/lectures/:id/start` · `…/close` | state machine `scheduled → open → closed` (`409 LECTURE_STATE`) |
| `GET /teacher/lectures/:id/qr` | `{token, issued_at, expires_at, server_now}` — only for an **open** lecture inside its window (`409 LECTURE_NOT_OPEN`, `ATTENDANCE_WINDOW_ENDED`); 120 req/min |
| `GET /teacher/lectures/:id/attendance` | live table (poll this) |
| `POST /teacher/lectures/:id/attendance/manual` `{student_id}` | fallback for a lost phone; open lectures only; audited |
| `GET /teacher/lectures/:id/attendance.csv` | CSV, formula-injection safe, UTF-8 with BOM |
| `GET /teacher/device-requests` · `POST /teacher/device-requests/:id/review` `{decision:"approve"|"reject", note?}` | review (only for students in the teacher's courses) |
| `GET /teacher/security-events` | warnings/critical events scoped to the teacher's courses |

## Admin endpoints (`role=admin`)
Optional (teachers do **not** need an admin): `POST /admin/users` `{institutional_id, name, email?, role, password?}` (password required for teacher/admin; student = roster placeholder) → `201 {id}` · `POST /admin/departments` `{code, name_en, name_ar}` · `GET /admin/users?role&search` · `PATCH /admin/users/:id/status` · `POST /admin/users/:id/reset-password` `{password}` (forgotten password; revokes sessions) · `POST /admin/users/:id/revoke-sessions` · `POST /admin/courses/:id/teachers`.
User names, titles and descriptions may be Arabic (any Unicode).

## Misc
`GET /health` → `{status:"ok", time}` (no auth). Pagination: `page` (≥1), `page_size` (1–100, default 20). Validation failures: `400 VALIDATION_ERROR` with `details:[{path,message}]`. CORS: only origins in `ALLOWED_ORIGINS`.
