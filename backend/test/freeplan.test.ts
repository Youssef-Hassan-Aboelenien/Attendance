import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { DB, T0, app, clockState, makeCourseAndLecture, makeUser, newPhone, qrFor, sign, teacherToken, freshNonce } from "./helpers";
import { enrollmentProofMessage, resumeProofMessage } from "../src/lib/deviceProof";

// Workers FREE plan: max 50 D1 queries per invocation (Cloudflare docs, "D1 limits"). We hold ourselves to a stricter
// budget so there is headroom. Counting wraps the D1 binding: every run/first/all/raw and every statement in batch().
const BUDGET = 25;

function countingDb(db: D1Database) {
  const state = { n: 0 };
  const wrapStmt = (st: D1PreparedStatement): D1PreparedStatement =>
    new Proxy(st, {
      get(target, prop) {
        if (prop === "bind") return (...a: unknown[]) => wrapStmt(target.bind(...a));
        if (prop === "run" || prop === "first" || prop === "all" || prop === "raw") return (...a: unknown[]) => { state.n++; return (target as any)[prop](...a); };
        const v = (target as any)[prop];
        return typeof v === "function" ? v.bind(target) : v;
      },
    });
  const proxy = new Proxy(db, {
    get(target, prop) {
      if (prop === "prepare") return (sql: string) => wrapStmt(target.prepare(sql));
      if (prop === "batch") return (stmts: D1PreparedStatement[]) => { state.n += stmts.length; return target.batch(stmts); };
      const v = (target as any)[prop];
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
  return { db: proxy as D1Database, state };
}

async function measured(method: string, path: string, opts: { token?: string; body?: unknown } = {}) {
  const { db, state } = countingDb(DB);
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  const res = await app.request(path, { method, headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined }, { ...env, DB: db });
  return { status: res.status, queries: state.n, text: await res.text() };
}

describe("Workers Free plan budget (queries per request)", () => {
  it("every main request stays within the budget, including a 90-student enrollment and a large CSV", async () => {
    const teacher = await makeUser("teacher", "T", "FT1"); const tTok = await teacherToken(teacher);
    const stu = await makeUser("student", "Student", "FS1");
    const { course, lecture } = await makeCourseAndLecture(teacher.id, [stu.id]);
    const phone = await newPhone();
    clockState.now = T0;
    const results: Record<string, number> = {};
    const check = (name: string, r: { status: number; queries: number }, ok = [200, 201]) => { results[name] = r.queries; expect(ok, name).toContain(r.status); expect(r.queries, `${name} must be counted (guards against a vacuous counter)`).toBeGreaterThan(0); expect(r.queries, name).toBeLessThanOrEqual(BUDGET); };

    check("teacher login", await measured("POST", "/api/auth/login", { body: { username: "FT1", password: teacher.code, client: "web" } }));
    // student sign-up (claim): challenge then complete, then a silent resume (new session) with the same key
    const uid = "FS1";
    const ch1 = await measured("POST", "/api/auth/device/challenge", { body: { university_id: uid } }); check("sign-up challenge", ch1);
    const challenge = JSON.parse(ch1.text).data.challenge as string;
    const done = await measured("POST", "/api/auth/device/complete", { body: { university_id: uid, challenge, name: "طالب", department: "math_cs", public_key: phone.publicKey, platform: "android", installation_id: phone.installationId, signature: await sign(phone, enrollmentProofMessage({ universityId: uid, publicKey: phone.publicKey, challenge })) } });
    check("sign-up complete", done);
    const sTok = JSON.parse(done.text).data.token as string;
    const ch2 = await measured("POST", "/api/auth/device/challenge", { body: { university_id: uid } }); check("resume challenge", ch2);
    const c2 = JSON.parse(ch2.text).data.challenge as string;
    check("resume complete", await measured("POST", "/api/auth/device/complete", { body: { university_id: uid, challenge: c2, installation_id: phone.installationId, signature: await sign(phone, resumeProofMessage({ universityId: uid, challenge: c2 })) } }));
    check("attendance", await measuredAttend(sTok, stu.id, phone, await qrFor(lecture)));
    check("teacher QR", await measured("GET", `/api/teacher/lectures/${lecture}/qr`, { token: tTok }));
    check("dashboard", await measured("GET", "/api/teacher/dashboard", { token: tTok }));
    check("live attendance", await measured("GET", `/api/teacher/lectures/${lecture}/attendance`, { token: tTok }));
    check("student dashboard data", await measured("GET", "/api/student/lectures", { token: sTok }));

    // 90 students in a single enrollment request, then a CSV for the whole class
    const ids: string[] = [];
    for (let i = 0; i < 90; i++) { const u = await makeUser("student", `طالب ${i}`, `BULK${i}`); ids.push(u.iid); }
    check("enroll 90", await measured("POST", `/api/teacher/courses/${course}/enrollments`, { token: tTok, body: { institutional_ids: ids } }));
    const csv = await measured("GET", `/api/teacher/lectures/${lecture}/attendance.csv`, { token: tTok });
    check("csv of 91 students", csv);
    expect(csv.text.split("\r\n").length).toBeGreaterThan(90);
    console.log("D1 queries per request:", JSON.stringify(results));
  });
});

async function measuredAttend(sTok: string, sid: string, phone: Awaited<ReturnType<typeof newPhone>>, token: string) {
  // Build the proof exactly as the phone does, then count the server's queries for the submission.
  const { attendanceProofMessage } = await import("../src/lib/deviceProof");
  const { bytesToBase64 } = await import("../src/lib/encoding");
  const nonce = freshNonce();
  const sig = bytesToBase64(new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, phone.privateKey, new TextEncoder().encode(attendanceProofMessage({ keyId: phone.keyId, userId: sid, token, nonce })))));
  return measured("POST", "/api/student/attendance", { token: sTok, body: { token, nonce, signature: sig, key_id: phone.keyId } });
}
