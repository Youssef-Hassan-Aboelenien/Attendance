// OPTIONAL. Teachers create their own accounts on the website, so most deployments never need an admin.
// An admin is only useful to reset a teacher's forgotten password or add departments. This prints SQL for one admin.
// The password is read from the environment, hashed here with the same scheme as the Worker, and only the hash goes in the SQL.
// CREDENTIAL_PEPPER must be the SAME value you stored with `wrangler secret put CREDENTIAL_PEPPER`.
//   CREDENTIAL_PEPPER='...' ADMIN_USERNAME=admin ADMIN_NAME="Site Admin" ADMIN_PASSWORD='...' node scripts/create-admin-sql.mjs
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
const { CREDENTIAL_PEPPER, ADMIN_USERNAME, ADMIN_NAME, ADMIN_PASSWORD } = process.env;
if (!CREDENTIAL_PEPPER || CREDENTIAL_PEPPER.length < 32 || !ADMIN_USERNAME || !ADMIN_NAME || !ADMIN_PASSWORD || ADMIN_PASSWORD.length < 8) {
  console.error("Set CREDENTIAL_PEPPER (>= 32 chars, same as the Worker secret), ADMIN_USERNAME, ADMIN_NAME and ADMIN_PASSWORD (>= 8 chars)."); process.exit(1);
}
const salt = randomBytes(16).toString("base64");
const mac = createHmac("sha256", CREDENTIAL_PEPPER).update(`PW1|${salt}|${ADMIN_PASSWORD}`).digest("base64");
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const now = Date.now();
writeFileSync("first-admin.sql", `INSERT INTO users (id, institutional_id, name, email, credential_hash, role, status, created_at, updated_at) VALUES (${q(randomUUID())}, ${q(ADMIN_USERNAME)}, ${q(ADMIN_NAME)}, NULL, ${q(`pw1$${salt}$${mac}`)}, 'admin', 'active', ${now}, ${now});\n`, { mode: 0o600 });
console.log("Wrote first-admin.sql (contains a hash, not the password). Apply it with wrangler d1 execute, then delete the file.");
