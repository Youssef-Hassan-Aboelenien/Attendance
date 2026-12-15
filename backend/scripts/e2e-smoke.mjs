// End-to-end smoke test over real HTTP against a running `wrangler dev` (default http://localhost:8787).
// Simulates the student phone with Node WebCrypto (ECDSA P-256). It does NOT exercise a camera.
import { webcrypto as crypto, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
const BASE = process.env.API ?? "http://localhost:8787";
const joinCode = (readFileSync(new URL("../.dev.vars", import.meta.url), "utf8").match(/^TEACHER_SIGNUP_CODE=(.+)$/m) ?? [])[1];
const T = { id: `DR_smoke${Date.now() % 100000}`, name: "د. أحمد محمود", pw: "smoke-pass-12345" };
const S = { id: "20240001", name: "يوسف حسن" };
const S2 = "20240002"; // on the roster but never signs up
let failures = 0;
const check = (name, ok, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  " + extra : ""}`); if (!ok) failures++; };
const b64 = (buf) => Buffer.from(buf).toString("base64");

async function http(method, path, { cookie, bearer, body } = {}) {
  const h = { "Content-Type": "application/json" };
  if (cookie) { h.Cookie = cookie; h.Origin = BASE; h["X-Requested-With"] = "attendance-web"; }
  if (bearer) h.Authorization = `Bearer ${bearer}`;
  const r = await fetch(BASE + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {}
  return { status: r.status, json, text, headers: r.headers };
}

const su = await http("POST", "/api/auth/teacher-signup", { body: { username: T.id, name: T.name, password: T.pw, join_code: "definitely-wrong" } });
check("teacher sign-up with a wrong join code is refused", su.status === 403 && su.json?.error?.code === "INVALID_JOIN_CODE", su.json?.error?.code);
const su2 = await http("POST", "/api/auth/teacher-signup", { body: { username: T.id, name: T.name, password: T.pw, join_code: joinCode } });
check("teacher creates their own account (username + password, no admin)", su2.status === 201, su2.json?.error?.code ?? "");
const tl = await http("POST", "/api/auth/login", { body: { username: T.id, password: T.pw, client: "web" } });
check("teacher web login sets HttpOnly cookie", tl.status === 200 && /HttpOnly/i.test(tl.headers.get("set-cookie") ?? ""));
const cookie = (tl.headers.get("set-cookie") ?? "").split(";")[0];
const code = `E2E-${Date.now() % 100000}`;
const course = await http("POST", "/api/teacher/courses", { cookie, body: { code, name: "هندسة البرمجيات", description: "" } });
check("teacher creates Arabic-named course", course.status === 201);
const cid = course.json.data.id;
const enr = await http("POST", `/api/teacher/courses/${cid}/enrollments`, { cookie, body: { institutional_ids: [S.id, S2] } });
check("teacher adds IDs to roster (placeholders created)", enr.status === 201 && enr.json.data.enrolled.length === 2 && enr.json.data.created_placeholders.length >= 1);
const now = Date.now();
const lec = await http("POST", `/api/teacher/courses/${cid}/lectures`, { cookie, body: { title: "المحاضرة الأولى", scheduled_start: now, scheduled_end: now + 3600000, attendance_window_minutes: 30 } });
const lid = lec.json.data.id;
check("QR refused before lecture starts", (await http("GET", `/api/teacher/lectures/${lid}/qr`, { cookie })).json?.error?.code === "LECTURE_NOT_OPEN");
check("teacher starts lecture", (await http("POST", `/api/teacher/lectures/${lid}/start`, { cookie })).status === 200);

// --- student phone: key pair + first sign-up (university ID + name + department; no password)
const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const pub = b64(await crypto.subtle.exportKey("spki", kp.publicKey));
const keyId = createHash("sha256").update(Buffer.from(pub, "base64")).digest("hex");
const sign = async (m) => b64(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, kp.privateKey, new TextEncoder().encode(m)));
const depts = await http("GET", "/api/departments");
check("departments list is public and includes Arabic names", depts.status === 200 && depts.json.data.some((d) => d.code === "math_cs" && d.name_ar.length > 0));
const ch1 = await http("POST", "/api/auth/device/challenge", { body: { university_id: S.id } });
check("challenge says mode=claim for a fresh roster ID", ch1.json?.data?.mode === "claim", ch1.json?.error?.code ?? "");
if (ch1.json?.data?.mode !== "claim") { console.log("  (already signed up from an earlier run; run `npm run db:reset:local` to rerun fully)"); process.exit(failures ? 1 : 0); }
const ch = ch1.json.data.challenge;
const comp = await http("POST", "/api/auth/device/complete", { body: { university_id: S.id, challenge: ch, name: S.name, department: "math_cs", public_key: pub, platform: "android", signature: await sign(["ATT-ENROLL-v1", S.id.toLowerCase(), pub, ch].join("|")) } });
check("student signs up (claim) and gets a bearer token", comp.status === 201 && !!comp.json?.data?.token, comp.json?.error?.code ?? "");
const sTok = comp.json.data.token;
const me = await http("GET", "/api/student/profile", { bearer: sTok });
check("Arabic student name + department round-trip", me.json?.data?.name === S.name && me.json?.data?.department?.code === "math_cs", JSON.stringify(me.json?.data?.department));
const ch2 = await http("POST", "/api/auth/device/challenge", { body: { university_id: S.id } });
check("challenge now says mode=resume (no retyping)", ch2.json?.data?.mode === "resume");
const res = await http("POST", "/api/auth/device/complete", { body: { university_id: S.id, challenge: ch2.json.data.challenge, signature: await sign(["ATT-RESUME-v1", S.id.toLowerCase(), ch2.json.data.challenge].join("|")) } });
check("registered phone resumes with its key alone", res.status === 201 && res.json?.data?.mode === "resume");

const attend = async (token, nonce = crypto.randomUUID().replace(/-/g, "")) =>
  http("POST", "/api/student/attendance", { bearer: sTok, body: { token, nonce, signature: await sign(["ATT-PROOF-v1", keyId, me.json.data.id, token, nonce].join("|")), key_id: keyId } });

const q1 = await http("GET", `/api/teacher/lectures/${lid}/qr`, { cookie });
check("QR token issued, no-store, 15 s", q1.status === 200 && q1.headers.get("cache-control") === "no-store" && q1.json.data.expires_at - q1.json.data.issued_at === 15000);
const q1b = await http("GET", `/api/teacher/lectures/${lid}/qr`, { cookie });
if (q1b.json.data.issued_at === q1.json.data.issued_at) check("same window returns identical token", q1b.json.data.token === q1.json.data.token);
const a1 = await attend(q1.json.data.token);
check("student attendance accepted", a1.status === 201, a1.json?.error?.code ?? "");
const a2 = await attend(q1.json.data.token);
check("duplicate scan -> ALREADY_RECORDED (no 2nd row)", a2.status === 409 && a2.json.error.code === "ALREADY_RECORDED");
const live = await http("GET", `/api/teacher/lectures/${lid}/attendance`, { cookie });
check("teacher dashboard shows exactly 1 record", live.json.data.present_count === 1 && live.json.data.records[0].name === "يوسف حسن");

const waitMs = q1.json.data.expires_at - Date.now() + 200;
await new Promise((r) => setTimeout(r, Math.max(0, waitMs)));
const expiredTry = await attend(q1.json.data.token);
check("expired token rejected (real 15 s clock)", expiredTry.status === 410 && expiredTry.json.error.code === "QR_EXPIRED", expiredTry.json?.error?.code);
const csv = await http("GET", `/api/teacher/lectures/${lid}/attendance.csv`, { cookie });
check("CSV export contains Arabic names", csv.text.includes("يوسف حسن") && csv.text.includes(S2));
// new phone allowed in person by the teacher (no request from the student)
const stu = (await http("GET", `/api/teacher/courses/${cid}/students?page_size=50`, { cookie })).json.data.find((x) => x.institutional_id === S.id);
check("teacher allows a new phone in person", (await http("POST", `/api/teacher/courses/${cid}/students/${stu.id}/allow-new-phone`, { cookie })).status === 200);
check("old phone's session is dead", (await http("GET", "/api/student/profile", { bearer: sTok })).status === 401);
const kp2 = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const pub2 = b64(await crypto.subtle.exportKey("spki", kp2.publicKey));
const ch3 = (await http("POST", "/api/auth/device/challenge", { body: { university_id: S.id } })).json.data;
check("challenge says mode=replace for the new phone", ch3.mode === "replace");
const done2 = await http("POST", "/api/auth/device/complete", { body: { university_id: S.id, challenge: ch3.challenge, public_key: pub2, platform: "android", signature: b64(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, kp2.privateKey, new TextEncoder().encode(["ATT-ENROLL-v1", S.id.toLowerCase(), pub2, ch3.challenge].join("|")))) } });
check("new phone signs in with the same ID (name kept)", done2.status === 201 && done2.json.data.user.name === S.name);
check("teacher closes lecture", (await http("POST", `/api/teacher/lectures/${lid}/close`, { cookie })).status === 200);
check("QR refused after close", (await http("GET", `/api/teacher/lectures/${lid}/qr`, { cookie })).status === 409);
const secret = (readFileSync(new URL("../.dev.vars", import.meta.url), "utf8").match(/^QR_SIGNING_SECRET=(.+)$/m) ?? [])[1];
check("signing secret was read from .dev.vars", !!secret && secret.length >= 32);
check("QR response never contains the signing secret", !!secret && !q1.text.includes(secret));
console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll smoke checks passed");
process.exit(failures ? 1 : 0);
