# Deployment on Cloudflare

**Recommended arrangement (single Worker):** one Cloudflare Worker serves `/api/*` (Hono) **and** the built teacher website as static assets (`assets.run_worker_first: ["/api/*"]`, SPA fallback), with one D1 database. One origin means no CORS configuration and a first-party `SameSite=Strict` cookie. The Flutter app is built separately and talks to the Worker's `https://` URL.

The steps below are the repeatable setup guide. They have been used to provision and deploy this project's production Worker and D1 database; its current deployment and remaining verification gaps are summarized in [`PROJECT_PROGRESS.md`](./PROJECT_PROGRESS.md). For a different Cloudflare account, create its own database and secrets rather than reusing this deployment's credentials.

## 0. Runs on the Workers Free plan
The design was built around the Free plan limits (verified in Cloudflare's docs): 100 000 requests/day, 10 ms CPU per request, 50 D1 queries per invocation, D1 5 M rows read / 100 k rows written per day, 5 GB storage, 10 databases. How the code stays inside them is in `docs/SECURITY.md` §11 (HMAC password hashing instead of PBKDF2, ≤ 9 queries per endpoint, 5 s polling). Honest caveat: **CPU time per request could not be measured outside Cloudflare** — after deploying, look at the Worker's CPU-time metrics. Paid plan prices were not checked and are not needed.

## 1. Prerequisites
Node 20+ (tested on 22), a Cloudflare account, Git. Everything runs through `npx wrangler` (installed as a dev dependency, v4.x).

## 2. Authenticate
```bash
cd backend && npm install
npx wrangler login          # opens a browser; or set CLOUDFLARE_API_TOKEN for CI (never commit it)
npx wrangler whoami
```
## 3. Create the production database
```bash
npx wrangler d1 create attendance-db
```
Copy the printed `database_id` into `backend/wrangler.jsonc` (`d1_databases[0].database_id`). The database ID in this deployment's config points to its production `attendance-db`; when setting up a different Cloudflare account, create a database there and replace the ID.
## 4. Apply migrations (production)
```bash
npx wrangler d1 migrations list attendance-db --remote
npx wrangler d1 migrations apply attendance-db --remote
npx wrangler d1 execute attendance-db --remote --command "SELECT name FROM sqlite_master WHERE type='table'"
```
Never run a reset against `--remote`. (The reset script only touches local state.)
## 5. Secrets and variables
```bash
openssl rand -base64 48 | npx wrangler secret put QR_SIGNING_SECRET
openssl rand -base64 48 > pepper.txt && npx wrangler secret put CREDENTIAL_PEPPER < pepper.txt   # delete pepper.txt after (store the pepper safely)
```
The two secrets must be different. **Back up `CREDENTIAL_PEPPER` somewhere safe**: losing or changing it invalidates every teacher password.
Variables live in `wrangler.jsonc`: `ENVIRONMENT=production` (enables the `Secure` cookie flag) and `ALLOWED_ORIGINS` (leave empty with single-origin hosting; only set it if the website is served from another origin). Local development uses `backend/.dev.vars` (copy `.dev.vars.example`).
## 6. Build the website and deploy
```bash
cd web && npm ci && npm run build     # -> web/dist
cd ../backend && npx wrangler deploy  # uploads the Worker + ../web/dist assets; prints https://attendance-api.<subdomain>.workers.dev
```
(`wrangler.jsonc` `name` can be changed; add a custom domain in the dashboard if you have one.) `npm run deploy` is the same command. The `scheduled()` housekeeping runs from the cron trigger in `wrangler.jsonc` (`17 3 * * *`).
## 7. Teacher accounts (no administrator needed)
Set the **teacher join code** once and give it to your teachers (it is how the system knows who may become a teacher):
```bash
cd backend && npx wrangler secret put TEACHER_SIGNUP_CODE      # e.g. a phrase of 12+ characters; unset = teacher sign-up disabled
```
Each teacher then opens `https://<url>/` → **New teacher? Create an account**, chooses a username (e.g. `DR_john`) and password, enters the join code, and can immediately create courses, lectures and rosters, and allow students onto new phones. A forgotten teacher password needs an admin (`scripts/create-admin-sql.mjs`, optional) or you re-create the account. Extra departments: optional admin API `POST /api/admin/departments`.
## 8. Point the Flutter app at production
`flutter build apk --release --dart-define=API_BASE_URL=https://<your-worker-url>` (see `mobile/README.md`).
## 9. Operations
* **Logs:** `npx wrangler tail` (live) or the dashboard (observability is enabled). The app never logs tokens, passwords or request bodies.
* **Secret rotation:** `wrangler secret put QR_SIGNING_SECRET` again → QR codes issued before the change stop verifying (≤15 s impact). Rotate immediately if leaked.
* **Backup/recovery:** D1 Time Travel keeps 30 days (Paid) / 7 days (Free): `npx wrangler d1 time-travel info attendance-db` then `… time-travel restore attendance-db --timestamp=<unix>` (overwrites in place — rehearse first). SQL snapshot: `npx wrangler d1 export attendance-db --remote --output backup.sql` (store it encrypted; it contains personal data and password hashes). Test a restore into a scratch database before you need it.
* **Dev/prod separation:** local D1 lives in `backend/.wrangler/state`; production is only touched with `--remote`. For a staging copy create a second database/Worker name and a separate secret.
## 10. Verify the deployment
1. `curl https://<url>/api/health` → `{"data":{"status":"ok",…}}`.
2. Open `https://<url>/`, create a teacher account with the join code, and sign in.
3. Create course → enroll a student → create & start a lecture → the QR appears and refreshes every 15 s.
4. Check response headers: `Cache-Control: no-store` on `/api/*`, cookie has `HttpOnly; Secure; SameSite=Strict`.
5. Look at the Worker's CPU-time metric after a few logins and a lecture: Free allows 10 ms/request. If an endpoint is close, tell me which one.
6. Run `API=https://<url> npm run smoke` only against a **throwaway** deployment (it creates data; it reads the join code from `backend/.dev.vars`, so it only works for a deployment that uses the same join code).
