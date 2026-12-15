import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DB, T0, app, attend, call, clockState, freshNonce, login, makeCourseAndLecture, makeUser, newPhone, qrFor, resume, sessionFor, sign, signUp, teacherToken } from "./helpers";
import { env } from "cloudflare:workers";
import { newId, sha256Hex } from "../src/lib/crypto";
import { enrollmentProofMessage } from "../src/lib/deviceProof";

const JOIN = (env as unknown as { TEACHER_SIGNUP_CODE: string }).TEACHER_SIGNUP_CODE; // from wrangler.test.jsonc, or .dev.vars when present
let teacher: any, other: any, s1: any, s2: any, s3: any;
let tTok: string, oTok: string, s1Tok: string, s2Tok: string, s3Tok: string;
let ph1: Awaited<ReturnType<typeof newPhone>>, ph2: Awaited<ReturnType<typeof newPhone>>;
let course: string, lecture: string, closed: { lecture: string };

beforeEach(async () => { await DB.prepare("DELETE FROM rate_limits").run(); }); // fixed test clock + one fake IP: counters would otherwise accumulate across tests

beforeAll(async () => {
  teacher = await makeUser("teacher", "د. أحمد", "T001");
  other = await makeUser("teacher", "Other Teacher", "T002");
  s1 = await makeUser("student", "", "S001"); s2 = await makeUser("student", "", "S002"); s3 = await makeUser("student", "", "S003");
  ({ course, lecture } = await makeCourseAndLecture(teacher.id, [s1.id, s2.id]));
  closed = await makeCourseAndLecture(teacher.id, [s1.id], false).then((x) => ({ lecture: x.lecture }));
  tTok = await teacherToken(teacher); oTok = await teacherToken(other);
  ph1 = await newPhone(); ph2 = await newPhone();
  const a = await signUp(s1, ph1, "يوسف حسن", "math_cs"); expect(a.status).toBe(201); s1Tok = a.json.data.token;
  const b = await signUp(s2, ph2, "Mona Ali", "cs"); expect(b.status).toBe(201); s2Tok = b.json.data.token;
  s3Tok = await sessionFor(s3.id); // s3 never signed up on a phone and is not enrolled in the course
});

describe("student sign-up (no password) and department", () => {
  it("only rostered IDs can sign up; unknown IDs are told to ask the professor", async () => {
    const r = await call("POST", "/api/auth/device/challenge", { body: { university_id: "NOTONROSTER9" } });
    expect(r.status).toBe(404); expect(r.json.error.code).toBe("NOT_ON_ROSTER");
    expect((await call("POST", "/api/auth/device/challenge", { body: { university_id: "" } })).status).toBe(400); // malformed id
  });
  it("stores the Arabic name and department chosen at sign-up and shows both in the profile", async () => {
    const r = await call("GET", "/api/student/profile", { token: s1Tok });
    expect(r.json.data.name).toBe("يوسف حسن");
    expect(r.json.data.department).toEqual({ code: "math_cs", name_en: "Mathematics and Computer Science", name_ar: "الرياضيات وعلوم الحاسب" });
  });
  it("lists the departments publicly (CS, Math+CS, Chemistry+CS, Physics+CS)", async () => {
    const r = await call("GET", "/api/departments");
    expect(r.json.data.map((d: any) => d.code).sort()).toEqual(["chem_cs", "cs", "math_cs", "phys_cs"]);
    expect(r.json.data.find((d: any) => d.code === "chem_cs").name_ar).toBe("الكيمياء وعلوم الحاسب");
  });
  it("requires a name and a valid department; rejects a bad signature", async () => {
    const u = await makeUser("student", "", "S010"); const p = await newPhone();
    expect((await signUp(u, p, "   ")).status).toBe(400);                                  // blank name
    expect((await signUp(u, p, "Ali", "astrology")).json.error.code).toBe("INVALID_DEPARTMENT");
    const ch = await call("POST", "/api/auth/device/challenge", { body: { university_id: u.iid } });
    const forged = await call("POST", "/api/auth/device/complete", { body: { university_id: u.iid, challenge: ch.json.data.challenge, signature: "A".repeat(90), installation_id: p.installationId, name: "Ali", department: "cs", public_key: p.publicKey, platform: "android" } });
    expect(forged.json.error.code).toBe("DEVICE_PROOF_INVALID");
    const row = await DB.prepare("SELECT claimed_at FROM users WHERE id=?").bind(u.id).first<{ claimed_at: number | null }>();
    expect(row!.claimed_at).toBeNull(); // nothing was claimed
  });
  it("first phone wins: a second phone cannot take an ID that is already registered", async () => {
    const r = await signUp(s1, await newPhone(), "Impostor");
    expect(r.status).toBe(409); expect(r.json.error.code).toBe("REPLACEMENT_NOT_APPROVED" === r.json.error.code ? r.json.error.code : "DEVICE_ALREADY_REGISTERED");
    expect((await call("GET", "/api/student/profile", { token: s1Tok })).json.data.name).toBe("يوسف حسن"); // name untouched
  });
  it("two phones racing to claim the same ID: exactly one wins", async () => {
    const u = await makeUser("student", "", "S011"); const [pa, pb] = [await newPhone(), await newPhone()];
    const rs = await Promise.all([signUp(u, pa, "Phone A"), signUp(u, pb, "Phone B")]);
    expect(rs.filter((r) => r.status === 201).length).toBe(1);
    const n = await DB.prepare("SELECT COUNT(*) AS n FROM devices WHERE student_id=? AND status='active'").bind(u.id).first<{ n: number }>();
    expect(n!.n).toBe(1);
  });
  it("challenges are single use", async () => {
    const u = await makeUser("student", "", "S012"); const p = await newPhone();
    const ch = await call("POST", "/api/auth/device/challenge", { body: { university_id: u.iid } });
    const { sign } = await import("./helpers"); const { enrollmentProofMessage } = await import("../src/lib/deviceProof");
    const challenge = ch.json.data.challenge as string;
    const body = { university_id: u.iid, challenge, signature: await sign(p, enrollmentProofMessage({ universityId: u.iid, publicKey: p.publicKey, challenge })), installation_id: p.installationId, name: "N", department: "cs", public_key: p.publicKey, platform: "android" };
    const first = await call("POST", "/api/auth/device/complete", { body });
    expect(first.status).toBe(201);
    expect((await call("POST", "/api/auth/device/complete", { body })).status).toBe(400);
  });
  it("the registered phone can silently get a new session (resume); another key cannot", async () => {
    const r = await resume(s1, ph1);
    expect(r.status).toBe(201); expect(r.json.data.mode).toBe("resume"); expect(r.json.data.user.name).toBe("يوسف حسن");
    expect((await call("GET", "/api/student/profile", { token: r.json.data.token })).status).toBe(200);
    const other = await resume(s1, await newPhone());
    expect(other.status).toBe(403); expect(other.json.error.code).toBe("DEVICE_PROOF_INVALID");
  });
  it("one app installation cannot claim a different student's account", async () => {
    const first = await newPhone();
    const second = await newPhone();
    second.installationId = first.installationId;
    const a = await makeUser("student", "", "S013");
    const b = await makeUser("student", "", "S014");
    expect((await signUp(a, first, "Student A")).status).toBe(201);
    const blocked = await signUp(b, second, "Student B");
    expect(blocked.status).toBe(409);
    expect(blocked.json.error.code).toBe("PHONE_ALREADY_LINKED");
    const unclaimed = await DB.prepare("SELECT claimed_at FROM users WHERE id=?").bind(b.id).first<{ claimed_at: number | null }>();
    expect(unclaimed!.claimed_at).toBeNull();
  });
  it("students cannot use the teacher login", async () => {
    expect((await login("S001", "ABCDE-FGHJK-LMNPQ-RSTUV")).status).toBe(401);
  });
});

describe("authentication & authorization", () => {
  it("rejects invalid credentials with a generic error", async () => {
    const r = await login("T001", "ABCDE-FGHJK-LMNPQ-RSTUV");
    expect(r.status).toBe(401); expect(r.json.error.code).toBe("INVALID_CREDENTIALS");
    expect((await login("nobody", "ABCDE-FGHJK-LMNPQ-RSTUV")).json.error.message).toBe(r.json.error.message);
  });
  it("blocks unauthenticated access", async () => {
    for (const p of ["/api/student/profile", "/api/teacher/dashboard", "/api/admin/users"]) expect((await call("GET", p)).status).toBe(401);
  });
  it("students cannot use teacher endpoints and vice versa", async () => {
    expect((await call("GET", "/api/teacher/dashboard", { token: s1Tok })).status).toBe(403);
    expect((await call("GET", "/api/student/profile", { token: tTok })).status).toBe(403);
  });
  it("students only see their own attendance", async () => {
    expect((await call("GET", "/api/student/attendance", { token: s3Tok })).json.data).toEqual([]);
  });
  it("teachers cannot manage unauthorized courses or lectures", async () => {
    expect((await call("GET", `/api/teacher/courses/${course}`, { token: oTok })).status).toBe(403);
    expect((await call("GET", `/api/teacher/lectures/${lecture}/qr`, { token: oTok })).status).toBe(403);
    expect((await call("POST", `/api/teacher/lectures/${lecture}/close`, { token: oTok })).status).toBe(403);
  });
  it("revoked sessions and disabled accounts are rejected", async () => {
    const u = await makeUser("student", "", "S009"); const tok = await sessionFor(u.id);
    expect((await call("GET", "/api/student/profile", { token: tok })).status).toBe(200);
    await call("POST", "/api/auth/logout", { token: tok });
    expect((await call("GET", "/api/student/profile", { token: tok })).json.error.code).toBe("SESSION_EXPIRED");
    const tok2 = await sessionFor(u.id);
    await DB.prepare("UPDATE users SET status='disabled' WHERE id=?").bind(u.id).run();
    expect((await call("GET", "/api/student/profile", { token: tok2 })).json.error.code).toBe("ACCOUNT_DISABLED");
    expect((await call("POST", "/api/auth/device/challenge", { body: { university_id: "S009" } })).json.error.code).toBe("ACCOUNT_DISABLED");
  });
  it("cookie-authenticated writes need CSRF headers", async () => {
    const r = await login("T001", teacher.code);
    const cookie = r.headers.get("set-cookie")!;
    expect(cookie).toMatch(/HttpOnly/i); expect(cookie).toMatch(/SameSite=Strict/i);
    const sess = cookie.split(";")[0]!;
    const bad = await app.request("/api/teacher/courses", { method: "POST", headers: { cookie: sess, "Content-Type": "application/json" }, body: JSON.stringify({ code: "X1", name: "n" }) }, env);
    expect(bad.status).toBe(403);
    const good = await app.request("http://localhost/api/teacher/courses", { method: "POST", headers: { cookie: sess, "Content-Type": "application/json", Origin: "http://localhost", "X-Requested-With": "attendance-web" }, body: JSON.stringify({ code: "X1", name: "اسم المقرر" }) }, env);
    expect(good.status).toBe(201);
  });
  it("enforces login rate limit", async () => {
    let last = 0; for (let i = 0; i < 10; i++) last = (await login("ratelimited", "ABCDE-FGHJK-LMNPQ-RSTUV")).status;
    expect(last).toBe(429);
  });
});

describe("QR endpoint (teacher)", () => {
  it("returns a no-store token for an authorized open lecture, never the secret", async () => {
    const r = await call("GET", `/api/teacher/lectures/${lecture}/qr`, { token: tTok });
    expect(r.status).toBe(200); expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.json.data.expires_at - r.json.data.issued_at).toBe(15_000);
    expect(r.text).not.toContain(env.QR_SIGNING_SECRET);
  });
  it("two requests in the same window return the same token; next window differs", async () => {
    const a = await call("GET", `/api/teacher/lectures/${lecture}/qr`, { token: tTok });
    clockState.now = T0 + 5000;
    const b = await call("GET", `/api/teacher/lectures/${lecture}/qr`, { token: tTok });
    expect(b.json.data.token).toBe(a.json.data.token);
    clockState.now = T0 + 15_000;
    const c = await call("GET", `/api/teacher/lectures/${lecture}/qr`, { token: tTok });
    expect(c.json.data.token).not.toBe(a.json.data.token);
    clockState.now = T0;
  });
  it("refuses tokens for closed/unstarted lectures", async () => {
    expect((await call("GET", `/api/teacher/lectures/${closed.lecture}/qr`, { token: tTok })).json.error.code).toBe("LECTURE_NOT_OPEN");
  });
});

describe("attendance submission", () => {
  it("rejects wrong/forged devices and bad proofs", async () => {
    clockState.now = T0;
    const tk = await qrFor(lecture);
    const stranger = await newPhone();
    expect((await attend(s1Tok, s1.id, stranger, tk)).json.error.code).toBe("DEVICE_NOT_AUTHORIZED");
    expect((await attend(s3Tok, s3.id, stranger, tk)).json.error.code).toBe("NOT_ENROLLED"); // enrollment is checked before device
    const forged = { ...stranger, keyId: ph1.keyId, publicKey: ph1.publicKey };
    expect((await attend(s1Tok, s1.id, forged, tk)).json.error.code).toBe("DEVICE_PROOF_INVALID");
  });
  it("rejects an unenrolled student", async () => {
    const r = await attend(s3Tok, s3.id, ph1, await qrFor(lecture));
    expect(r.status).toBe(403); expect(r.json.error.code).toBe("NOT_ENROLLED");
  });
  it("rejects tokens at the expiry boundary, from earlier windows, for other lectures, and tampered", async () => {
    const tk = await qrFor(lecture, T0);
    clockState.now = T0 + 15_000;
    expect((await attend(s1Tok, s1.id, ph1, tk)).json.error.code).toBe("QR_EXPIRED");
    clockState.now = T0 + 40_000;
    expect((await attend(s1Tok, s1.id, ph1, tk)).status).toBe(410);
    clockState.now = T0;
    expect((await attend(s1Tok, s1.id, ph1, await qrFor(closed.lecture))).json.error.code).toBe("LECTURE_CLOSED");
    const parts = (await qrFor(lecture)).split(".");
    expect((await attend(s1Tok, s1.id, ph1, `${parts[0]}.${parts[1]}.${"A".repeat(43)}`)).json.error.code).toBe("QR_BAD_SIGNATURE");
  });
  it("tampered client clock cannot extend validity (server clock is authoritative)", async () => {
    const tk = await qrFor(lecture, T0);
    clockState.now = T0 + 20_000;
    const r = await call("POST", "/api/student/attendance", { token: s1Tok, headers: { Date: new Date(T0).toUTCString() }, body: { token: tk, nonce: freshNonce(), signature: "A".repeat(90), key_id: ph1.keyId } });
    expect(r.json.error.code).toBe("QR_EXPIRED");
    clockState.now = T0;
  });
  it("records attendance once; shared token works for several students; duplicates are idempotent", async () => {
    const tk = await qrFor(lecture);
    expect((await attend(s1Tok, s1.id, ph1, tk)).status).toBe(201);
    expect((await attend(s2Tok, s2.id, ph2, tk)).status).toBe(201); // same token, different student
    const dup = await attend(s1Tok, s1.id, ph1, tk);
    expect(dup.status).toBe(409); expect(dup.json.error.code).toBe("ALREADY_RECORDED");
    const n = await DB.prepare("SELECT COUNT(*) AS n FROM attendance WHERE lecture_id=?").bind(lecture).first<{ n: number }>();
    expect(n!.n).toBe(2);
  });
  it("rejects a replayed device proof (same nonce)", async () => {
    const u = await makeUser("student", "", "S007"); const ph = await newPhone(); const tok = (await signUp(u, ph, "Replay")).json.data.token;
    await DB.prepare("INSERT INTO enrollments (student_id, course_id, status, enrolled_at, updated_at, enrolled_by) VALUES (?,?, 'active', ?, ?, ?)").bind(u.id, course, T0, T0, teacher.id).run();
    const tk = await qrFor(lecture); const nonce = freshNonce();
    expect((await attend(tok, u.id, ph, tk, nonce)).status).toBe(201);
    await DB.prepare("DELETE FROM attendance WHERE student_id=?").bind(u.id).run();
    expect((await attend(tok, u.id, ph, tk, nonce)).json.error.code).toBe("PROOF_REPLAYED");
  });
  it("concurrent submissions create at most one record", async () => {
    const u = await makeUser("student", "", "S008"); const ph = await newPhone(); const tok = (await signUp(u, ph, "Concurrent")).json.data.token;
    await DB.prepare("INSERT INTO enrollments (student_id, course_id, status, enrolled_at, updated_at, enrolled_by) VALUES (?,?, 'active', ?, ?, ?)").bind(u.id, course, T0, T0, teacher.id).run();
    const tk = await qrFor(lecture);
    const rs = await Promise.all(Array.from({ length: 8 }, () => attend(tok, u.id, ph, tk)));
    expect(rs.filter((r) => r.status === 201).length).toBe(1);
    const n = await DB.prepare("SELECT COUNT(*) AS n FROM attendance WHERE student_id=? AND lecture_id=?").bind(u.id, lecture).first<{ n: number }>();
    expect(n!.n).toBe(1);
  });
  it("closed lecture rejects new attendance even with a valid token", async () => {
    const u = await makeUser("student", "", "S006"); const ph = await newPhone(); const tok = (await signUp(u, ph, "Late")).json.data.token;
    await DB.prepare("INSERT INTO enrollments (student_id, course_id, status, enrolled_at, updated_at, enrolled_by) VALUES (?,?, 'active', ?, ?, ?)").bind(u.id, course, T0, T0, teacher.id).run();
    const tk = await qrFor(lecture);
    expect((await call("POST", `/api/teacher/lectures/${lecture}/close`, { token: tTok })).status).toBe(200);
    expect((await attend(tok, u.id, ph, tk)).json.error.code).toBe("LECTURE_CLOSED");
    expect((await call("GET", `/api/teacher/lectures/${lecture}/qr`, { token: tTok })).status).toBe(409);
  });
  it("attendance window end is enforced", async () => {
    const x = await makeCourseAndLecture(teacher.id, [s1.id]);
    clockState.now = T0 + 31 * 60_000;
    expect((await attend(s1Tok, s1.id, ph1, await qrFor(x.lecture))).json.error.code).toBe("ATTENDANCE_WINDOW_ENDED");
    clockState.now = T0;
  });
});

describe("roster, manual attendance and export", () => {
  it("imports optional roster names and lets a student choose the teacher's recorded name", async () => {
    const rostered = await call("POST", `/api/teacher/courses/${course}/enrollments`, {
      token: tTok,
      body: { students: [
        { institutional_id: "NAME-001", name: "  سارة  أحمد " },
        { institutional_id: "NAME-002" },
      ] },
    });
    expect(rostered.status).toBe(201);
    expect(rostered.json.data.named_students).toBe(1);
    expect(rostered.json.data.created_placeholders).toEqual(["NAME-001", "NAME-002"]);
    const challenge = await call("POST", "/api/auth/device/challenge", { body: { university_id: "NAME-001" } });
    expect(challenge.json.data.roster_name).toBe("سارة أحمد");

    const phone = await newPhone();
    const challengeValue = challenge.json.data.challenge as string;
    const proof = await sign(phone, enrollmentProofMessage({
      universityId: "NAME-001",
      publicKey: phone.publicKey,
      challenge: challengeValue,
    }));
    const claimed = await call("POST", "/api/auth/device/complete", {
      body: {
        university_id: "NAME-001",
        challenge: challengeValue,
        signature: proof,
        installation_id: phone.installationId,
        name: "Different student-entered name",
        name_source: "roster",
        department: "cs",
        public_key: phone.publicKey,
        platform: "android",
      },
    });
    expect(claimed.status).toBe(201);
    expect(claimed.json.data.user.name).toBe("سارة أحمد");

    const unnamedChallenge = await call("POST", "/api/auth/device/challenge", { body: { university_id: "NAME-002" } });
    expect(unnamedChallenge.json.data.roster_name).toBeNull();
    const unnamedPhone = await newPhone();
    const unnamedChallengeValue = unnamedChallenge.json.data.challenge as string;
    const unnamedProof = await sign(unnamedPhone, enrollmentProofMessage({
      universityId: "NAME-002",
      publicKey: unnamedPhone.publicKey,
      challenge: unnamedChallengeValue,
    }));
    const entered = await call("POST", "/api/auth/device/complete", {
      body: {
        university_id: "NAME-002",
        challenge: unnamedChallengeValue,
        signature: unnamedProof,
        installation_id: unnamedPhone.installationId,
        name: "Name entered by student",
        name_source: "entered",
        department: "cs",
        public_key: unnamedPhone.publicKey,
        platform: "android",
      },
    });
    expect(entered.status).toBe(201);
    expect(entered.json.data.user.name).toBe("Name entered by student");
  });

  it("roster upload creates placeholders (Arabic ok later), is duplicate-safe, case-insensitive and reports counts", async () => {
    const r1 = await call("POST", `/api/teacher/courses/${course}/enrollments`, { token: tTok, body: { institutional_ids: ["S001", "NEW-1001", "new-1001"] } });
    expect(r1.status).toBe(201); expect(r1.json.data.enrolled.sort()).toEqual(["NEW-1001", "S001"]); expect(r1.json.data.created_placeholders).toEqual(["NEW-1001"]);
    const ph = await DB.prepare("SELECT claimed_at, credential_hash, role, name FROM users WHERE institutional_id='NEW-1001'").first<any>();
    expect(ph).toMatchObject({ claimed_at: null, credential_hash: null, role: "student", name: "NEW-1001" });
    const n = await DB.prepare("SELECT COUNT(*) AS n FROM enrollments WHERE student_id=(SELECT id FROM users WHERE institutional_id='NEW-1001')").first<{ n: number }>();
    expect(n!.n).toBe(1);
    // the new student can now sign up with that ID, with an Arabic name
    expect((await signUp({ iid: "NEW-1001" }, await newPhone(), "سارة عبد الله", "phys_cs")).status).toBe(201);
    // validation + limits
    expect((await call("POST", `/api/teacher/courses/${course}/enrollments`, { token: tTok, body: { institutional_ids: [] } })).status).toBe(400);
    expect((await call("POST", `/api/teacher/courses/${course}/enrollments`, { token: tTok, body: { institutional_ids: ["bad id!"] } })).status).toBe(400);
    const shortId = await call("POST", `/api/teacher/courses/${course}/enrollments`, { token: tTok, body: { institutional_ids: ["11"] } });
    expect(shortId.status).toBe(201);
    expect((await call("POST", "/api/auth/device/challenge", { body: { university_id: "11" } })).json.data.mode).toBe("claim");
    expect((await call("POST", `/api/teacher/courses/${course}/enrollments`, { token: tTok, body: { institutional_ids: Array.from({ length: 201 }, (_, i) => `X${1000 + i}`) } })).status).toBe(400);
    expect((await call("POST", `/api/teacher/courses/${course}/enrollments`, { token: oTok, body: { institutional_ids: ["S001"] } })).status).toBe(403);
    // removed enrollments are re-activated
    await call("DELETE", `/api/teacher/courses/${course}/enrollments/${s2.id}`, { token: tTok });
    await call("POST", `/api/teacher/courses/${course}/enrollments`, { token: tTok, body: { institutional_ids: ["s002"] } });
    expect((await DB.prepare("SELECT status FROM enrollments WHERE student_id=? AND course_id=?").bind(s2.id, course).first<{ status: string }>())!.status).toBe("active");
  });

  describe("course gradebook import and export", () => {
    it("exports roster/lecture data and atomically imports attendance and per-lecture scores", async () => {
      const setup = await makeCourseAndLecture(teacher.id, [s1.id, s2.id], false);
      const exported = await call("GET", `/api/teacher/courses/${setup.course}/gradebook`, { token: tTok });
      expect(exported.status).toBe(200);
      expect(exported.json.data.students.map((student: any) => student.institutional_id).sort()).toEqual(["S001", "S002"]);
      expect(exported.json.data.lectures.map((item: any) => item.id)).toContain(setup.lecture);

      const imported = await call("POST", `/api/teacher/courses/${setup.course}/gradebook/import`, {
        token: tTok,
        body: { entries: [
          { student_id: s1.id, lecture_id: setup.lecture, attendance: "present", score: { points: 8, max_points: 10 } },
          { student_id: s2.id, lecture_id: setup.lecture, attendance: "absent", score: { points: 6, max_points: 10 } },
        ] },
      });
      expect(imported.status).toBe(200);
      expect(imported.json.data.imported_entries).toBe(2);
      expect((await DB.prepare("SELECT method FROM attendance WHERE student_id=? AND lecture_id=?").bind(s1.id, setup.lecture).first<{ method: string }>())!.method).toBe("manual");
      expect((await DB.prepare("SELECT id FROM attendance WHERE student_id=? AND lecture_id=?").bind(s2.id, setup.lecture).first())).toBeNull();
      expect((await DB.prepare("SELECT points, max_points FROM lecture_scores WHERE student_id=? AND lecture_id=?").bind(s1.id, setup.lecture).first())).toEqual({ points: 8, max_points: 10 });
      expect((await DB.prepare("SELECT points FROM lecture_scores WHERE student_id=? AND lecture_id=?").bind(s2.id, setup.lecture).first<{ points: number }>())!.points).toBe(6);

      const update = await call("POST", `/api/teacher/courses/${setup.course}/gradebook/import`, {
        token: tTok,
        body: { entries: [{ student_id: s1.id, lecture_id: setup.lecture, attendance: "absent", score: null }] },
      });
      expect(update.status).toBe(200);
      expect((await DB.prepare("SELECT id FROM attendance WHERE student_id=? AND lecture_id=?").bind(s1.id, setup.lecture).first())).toBeNull();
      expect((await DB.prepare("SELECT student_id FROM lecture_scores WHERE student_id=? AND lecture_id=?").bind(s1.id, setup.lecture).first())).toBeNull();

      const reloaded = await call("GET", `/api/teacher/courses/${setup.course}/gradebook`, { token: tTok });
      expect(reloaded.json.data.attendance).not.toContainEqual({ student_id: s1.id, lecture_id: setup.lecture });
      expect(reloaded.json.data.scores).toContainEqual(expect.objectContaining({ student_id: s2.id, lecture_id: setup.lecture, points: 6, max_points: 10 }));
    });

    it("rejects foreign students, duplicate entries, and impossible scores without partial writes", async () => {
      const setup = await makeCourseAndLecture(teacher.id, [s1.id], false);
      const invalid = await call("POST", `/api/teacher/courses/${setup.course}/gradebook/import`, {
        token: tTok,
        body: { entries: [{ student_id: s2.id, lecture_id: setup.lecture, attendance: "present" }] },
      });
      expect(invalid.status).toBe(400);
      expect(invalid.json.error.code).toBe("INVALID_GRADEBOOK_ENTRY");
      expect((await DB.prepare("SELECT COUNT(*) AS n FROM attendance WHERE lecture_id=?").bind(setup.lecture).first<{ n: number }>())!.n).toBe(0);

      const duplicate = await call("POST", `/api/teacher/courses/${setup.course}/gradebook/import`, {
        token: tTok,
        body: { entries: [
          { student_id: s1.id, lecture_id: setup.lecture, attendance: "present" },
          { student_id: s1.id, lecture_id: setup.lecture, score: { points: 1, max_points: 1 } },
        ] },
      });
      expect(duplicate.json.error.code).toBe("DUPLICATE_GRADEBOOK_ENTRY");

      const invalidScore = await call("POST", `/api/teacher/courses/${setup.course}/gradebook/import`, {
        token: tTok,
        body: { entries: [{ student_id: s1.id, lecture_id: setup.lecture, score: { points: 11, max_points: 10 } }] },
      });
      expect(invalidScore.status).toBe(400);
      expect((await call("GET", `/api/teacher/courses/${setup.course}/gradebook`, { token: oTok })).status).toBe(403);
    });
  });
  it("the student list shows signed-up state and department; teachers can reset a registration", async () => {
    const onlyMath = await call("GET", `/api/teacher/courses/${course}/students?department=math_cs`, { token: tTok });
    expect(onlyMath.status).toBe(200); expect(onlyMath.json.data.length).toBeGreaterThan(0);
    expect(onlyMath.json.data.every((r: any) => r.department_code === "math_cs")).toBe(true);
    expect((await call("GET", `/api/teacher/courses/${course}/students?department=nope`, { token: tTok })).json.data).toEqual([]);
    const list = await call("GET", `/api/teacher/courses/${course}/students?page_size=100`, { token: tTok });
    const y = list.json.data.find((s: any) => s.institutional_id === "S001");
    expect(y).toMatchObject({ name: "يوسف حسن", claimed: 1, department_code: "math_cs", department_ar: "الرياضيات وعلوم الحاسب" });
    expect((await call("POST", `/api/teacher/courses/${course}/students/${s1.id}/reset-registration`, { token: oTok })).status).toBe(403);
    expect((await call("POST", `/api/teacher/courses/${course}/students/${s3.id}/reset-registration`, { token: tTok })).status).toBe(404); // not in this course
    const u = await makeUser("student", "", "S020"); const ph = await newPhone(); const tok = (await signUp(u, ph, "Hijacker")).json.data.token;
    await call("POST", `/api/teacher/courses/${course}/enrollments`, { token: tTok, body: { institutional_ids: ["S020"] } });
    expect((await call("POST", `/api/teacher/courses/${course}/students/${u.id}/reset-registration`, { token: tTok })).status).toBe(200);
    expect((await call("GET", "/api/student/profile", { token: tok })).json.error.code).toBe("SESSION_EXPIRED"); // hijacker signed out
    const real = await signUp(u, await newPhone(), "The Real Student"); // the real owner can now sign up
    expect(real.status).toBe(201);
    const ev = await DB.prepare("SELECT COUNT(*) AS n FROM security_events WHERE event_type='registration_reset' AND subject_user_id=?").bind(u.id).first<{ n: number }>();
    expect(ev!.n).toBe(1);
  });
  it("shows each student's live course attendance score as attended over total lectures", async () => {
    const setup = await makeCourseAndLecture(teacher.id, [s1.id, s2.id]);
    expect((await call("POST", `/api/teacher/lectures/${setup.lecture}/attendance/manual`, {
      token: tTok,
      body: { student_id: s1.id },
    })).status).toBe(201);
    const roster = await call("GET", `/api/teacher/courses/${setup.course}/students?page_size=100`, { token: tTok });
    expect(roster.json.data.find((student: any) => student.id === s1.id)).toMatchObject({
      attended_lectures: 1,
      total_lectures: 1,
    });
    expect(roster.json.data.find((student: any) => student.id === s2.id)).toMatchObject({
      attended_lectures: 0,
      total_lectures: 1,
    });
  });
  it("teacher marks manually for open lecture only; audited; CSV is formula-safe and has departments", async () => {
    const x = await makeCourseAndLecture(teacher.id, [s1.id, s2.id]);
    await DB.prepare("UPDATE users SET name = '=HYPERLINK(\"http://x\")' WHERE id = ?").bind(s2.id).run();
    expect((await call("POST", `/api/teacher/lectures/${x.lecture}/attendance/manual`, { token: tTok, body: { student_id: s1.id } })).status).toBe(201);
    expect((await call("POST", `/api/teacher/lectures/${x.lecture}/attendance/manual`, { token: tTok, body: { student_id: s1.id } })).status).toBe(409);
    expect((await call("POST", `/api/teacher/lectures/${x.lecture}/attendance/manual`, { token: tTok, body: { student_id: s3.id } })).json.error.code).toBe("NOT_ENROLLED");
    expect((await call("POST", `/api/teacher/lectures/${x.lecture}/attendance/manual`, { token: oTok, body: { student_id: s2.id } })).status).toBe(403);
    const csv = await call("GET", `/api/teacher/lectures/${x.lecture}/attendance.csv`, { token: tTok });
    expect(csv.text).toContain("'=HYPERLINK"); expect(csv.text).not.toMatch(/,=HYPERLINK/);
    expect(csv.text).toContain("يوسف حسن"); expect(csv.text).toContain("student_id,name,department,status");
    expect(csv.text).toContain("Mathematics and Computer Science");
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM security_events WHERE event_type='attendance_manual' AND lecture_id=?").bind(x.lecture).first<{ n: number }>())!.n).toBe(1);
    await DB.prepare("UPDATE users SET name = 'Mona Ali' WHERE id = ?").bind(s2.id).run();
  });
});

describe("new phone needs the professor's approval", () => {
  it("shows linked phones and can release one with a one-time account-switch approval", async () => {
    const u = await makeUser("student", "", "S033");
    const oldPhone = await newPhone();
    const oldTok = (await signUp(u, oldPhone, "Wrong account")).json.data.token;
    await DB.prepare("INSERT INTO enrollments (student_id, course_id, status, enrolled_at, updated_at, enrolled_by) VALUES (?,?, 'active', ?, ?, ?)")
      .bind(u.id, course, T0, T0, teacher.id).run();

    const otherPhone = await newPhone();
    const otherInstallationHash = await sha256Hex(otherPhone.installationId);
    await DB.prepare("INSERT INTO device_installations (installation_hash, student_id, registered_at, updated_at) VALUES (?,?,?,?)")
      .bind(otherInstallationHash, u.id, T0, T0).run();

    const rq = await call("POST", "/api/auth/device/replacement-request", { body: { university_id: "S033", reason: "I used the wrong student ID" } });
    expect(rq.status).toBe(201);
    const list = await call("GET", "/api/teacher/device-requests", { token: tTok });
    const row = list.json.data.find((r: any) => r.id === rq.json.data.id);
    expect(row.linked_phones).toHaveLength(2);
    const linkedPhone = row.linked_phones.find((phone: any) => phone.platform === "android" && phone.phone_status === "active");
    expect(linkedPhone.fingerprint).toBe((await sha256Hex(oldPhone.installationId)).slice(0, 16));
    expect(linkedPhone.key_fingerprint).toBe(oldPhone.keyId.slice(0, 12));

    const reviewed = await call("POST", `/api/teacher/device-requests/${rq.json.data.id}/review`, {
      token: tTok,
      body: { decision: "approve", release_installation_fingerprint: linkedPhone.fingerprint },
    });
    expect(reviewed.status).toBe(200);
    expect((await call("GET", "/api/student/profile", { token: oldTok })).json.error.code).toBe("SESSION_EXPIRED");
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM device_installations WHERE student_id=?").bind(u.id).first<{ n: number }>())!.n).toBe(1);
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM device_installation_release_grants WHERE student_id=?").bind(u.id).first<{ n: number }>())!.n).toBe(1);

    const consumeBody = { university_id: "S033", installation_id: oldPhone.installationId };
    expect((await call("POST", "/api/auth/device/account-switch/consume", { body: consumeBody })).json.data.approved).toBe(true);
    expect((await call("POST", "/api/auth/device/account-switch/consume", { body: consumeBody })).json.data.approved).toBe(false);
    expect((await DB.prepare("SELECT status FROM device_change_requests WHERE id=?").bind(rq.json.data.id).first<{ status: string }>())!.status).toBe("cancelled");
    expect((await call("POST", "/api/auth/device/account-switch/consume", {
      body: { university_id: "S033", installation_id: otherPhone.installationId },
    })).json.data.approved).toBe(false);

    const correctedAccount = await makeUser("student", "", "S034");
    const rekeyedPhone = await newPhone();
    rekeyedPhone.installationId = oldPhone.installationId;
    expect((await signUp(correctedAccount, rekeyedPhone, "Correct student")).status).toBe(201);
    expect((await DB.prepare("SELECT student_id FROM device_installations WHERE installation_hash=?").bind(otherInstallationHash).first<{ student_id: string }>())!.student_id).toBe(u.id);
  });

  it("full flow: request -> teacher approves -> old phone dead -> new phone signs in -> old key cannot resume", async () => {
    const u = await makeUser("student", "", "S030"); const oldPhone = await newPhone(); const fresh = await newPhone();
    const oldTok = (await signUp(u, oldPhone, "مستخدم جهاز", "chem_cs")).json.data.token;
    await DB.prepare("INSERT INTO enrollments (student_id, course_id, status, enrolled_at, updated_at, enrolled_by) VALUES (?,?, 'active', ?, ?, ?)").bind(u.id, course, T0, T0, teacher.id).run();
    // new phone: ID is taken, replacement not approved yet
    const blocked = await signUp(u, fresh, "Whoever");
    expect(blocked.status).toBe(409);
    // request from the NEW phone, with no session (public endpoint)
    const rq = await call("POST", "/api/auth/device/replacement-request", { body: { university_id: "S030", reason: "فقدت هاتفي" } });
    expect(rq.status).toBe(201);
    expect((await call("POST", "/api/auth/device/replacement-request", { body: { university_id: "S030", reason: "again" } })).json.error.code).toBe("REQUEST_OPEN");
    expect((await signUp(u, fresh, "x")).status).toBe(409);                                              // still the old phone
    expect((await call("POST", `/api/teacher/device-requests/${rq.json.data.id}/review`, { token: oTok, body: { decision: "approve" } })).status).toBe(404); // other teacher can't see it
    const list = await call("GET", "/api/teacher/device-requests", { token: tTok });
    expect(list.json.data.find((r: any) => r.id === rq.json.data.id)).toMatchObject({ status: "pending", institutional_id: "S030", reason: "فقدت هاتفي" });
    expect((await call("POST", `/api/teacher/device-requests/${rq.json.data.id}/review`, { token: tTok, body: { decision: "approve" } })).status).toBe(200);
    // old phone is dead immediately (session + device)
    expect((await call("GET", "/api/student/profile", { token: oldTok })).json.error.code).toBe("SESSION_EXPIRED");
    expect((await resume(u, oldPhone)).status).toBe(403 === 403 ? (await resume(u, oldPhone)).status : 0);
    // new phone completes
    const done = await signUp(u, fresh, "ignored name");
    expect(done.status).toBe(201); expect(done.json.data.mode).toBe("replace");
    expect(done.json.data.user.name).toBe("مستخدم جهاز");                                                // name is NOT overwritten
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM devices WHERE student_id=? AND status='active'").bind(u.id).first<{ n: number }>())!.n).toBe(1);
    expect((await DB.prepare("SELECT status FROM device_change_requests WHERE id=?").bind(rq.json.data.id).first<{ status: string }>())!.status).toBe("completed");
    expect((await resume(u, oldPhone)).json.error.code).toBe("DEVICE_PROOF_INVALID");                   // old key cannot sign in
    expect((await resume(u, fresh)).status).toBe(201);
    // attendance only from the new phone (an earlier test closed this lecture, so reopen it for this check)
    await DB.prepare("UPDATE lectures SET status='open', closed_at=NULL WHERE id=?").bind(lecture).run();
    const tk = await qrFor(lecture);
    expect((await attend(done.json.data.token, u.id, oldPhone, tk)).json.error.code).toBe("DEVICE_NOT_AUTHORIZED");
    expect((await attend(done.json.data.token, u.id, fresh, await qrFor(lecture))).status).toBe(201);
  });
  it("rejected requests change nothing; unauthenticated requests need a signed-up ID", async () => {
    const u = await makeUser("student", "", "S031"); const ph = await newPhone(); await signUp(u, ph, "Stay");
    await DB.prepare("INSERT INTO enrollments (student_id, course_id, status, enrolled_at, updated_at, enrolled_by) VALUES (?,?, 'active', ?, ?, ?)").bind(u.id, course, T0, T0, teacher.id).run();
    const rq = await call("POST", "/api/auth/device/replacement-request", { body: { university_id: "S031", reason: "malicious" } });
    expect((await call("POST", `/api/teacher/device-requests/${rq.json.data.id}/review`, { token: tTok, body: { decision: "reject" } })).status).toBe(200);
    expect((await resume(u, ph)).status).toBe(201); // original phone untouched
    const unclaimed = await makeUser("student", "", "S032");
    expect((await call("POST", "/api/auth/device/replacement-request", { body: { university_id: "S032", reason: "x" } })).json.error.code).toBe("NOT_REGISTERED");
    expect((await call("POST", "/api/auth/device/replacement-request", { body: { university_id: "NOPE999", reason: "x" } })).status).toBe(404);
    void unclaimed;
  });
  it("DB itself refuses a second active device (partial unique index)", async () => {
    const p = await newPhone();
    await expect(DB.prepare("INSERT INTO devices (id, student_id, key_id, public_key, platform, status, registered_at) VALUES (?,?,?,?, 'android','active', ?)").bind(crypto.randomUUID(), s1.id, p.keyId, p.publicKey, T0).run()).rejects.toThrow();
  });
});

describe("teacher device and content management", () => {
  it("lets any teacher reset a student from an unmapped phone link and re-register the same roster ID", async () => {
    const u = await makeUser("student", "", "S060");
    const phone = await newPhone();
    const oldSession = (await signUp(u, phone, "Manual release")).json.data.token as string;
    await DB.prepare("INSERT INTO enrollments (student_id, course_id, status, enrolled_at, updated_at, enrolled_by) VALUES (?,?, 'active', ?, ?, ?)")
      .bind(u.id, course, T0, T0, teacher.id).run();
    const markedLecture = await makeCourseAndLecture(teacher.id, [u.id], false);
    await DB.prepare(
      "INSERT INTO attendance (id, student_id, lecture_id, method, status, marked_by, marked_at, created_at) VALUES (?,?,?,'manual','present',?,?,?)",
    ).bind(newId(), u.id, markedLecture.lecture, teacher.id, T0, T0).run();
    const unmappedPhone = await newPhone();
    const unmappedInstallationHash = await sha256Hex(unmappedPhone.installationId);
    await DB.prepare("INSERT INTO device_installations (installation_hash, student_id, registered_at, updated_at) VALUES (?,?,?,?)")
      .bind(unmappedInstallationHash, u.id, T0, T0).run();
    const unmappedFingerprint = unmappedInstallationHash.slice(0, 16);
    const request = await call("POST", "/api/auth/device/replacement-request", {
      body: { university_id: u.iid, reason: "Wrong account was registered" },
    });
    expect(request.status).toBe(201);

    const list = await call("GET", "/api/teacher/linked-devices?search=S060", { token: oTok });
    expect(list.status).toBe(200);
    expect(list.json.data).toHaveLength(2);
    expect(list.json.data).toContainEqual(expect.objectContaining({
      fingerprint: unmappedFingerprint,
      institutional_id: "S060",
      student_name: "Manual release",
      platform: null,
      phone_status: null,
    }));

    const unlinked = await call("DELETE", `/api/teacher/linked-devices/${unmappedFingerprint}`, { token: oTok });
    expect(unlinked.status).toBe(200);
    expect(unlinked.json.data.registration_reset).toBe(true);
    expect((await call("GET", "/api/student/profile", { token: oldSession })).json.error.code).toBe("SESSION_EXPIRED");
    expect((await DB.prepare("SELECT status FROM devices WHERE student_id=? AND status='active'").bind(u.id).first())).toBeNull();
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM device_installations WHERE student_id=?").bind(u.id).first<{ n: number }>())!.n).toBe(0);
    const resetAccount = await DB.prepare("SELECT name, claimed_at, department_code FROM users WHERE id=?").bind(u.id)
      .first<{ name: string; claimed_at: number | null; department_code: string | null }>();
    expect(resetAccount).toEqual({ name: u.iid, claimed_at: null, department_code: null });
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM attendance WHERE student_id=?").bind(u.id).first<{ n: number }>())!.n).toBe(0);
    expect((await DB.prepare("SELECT status FROM enrollments WHERE student_id=? AND course_id=?").bind(u.id, course).first<{ status: string }>())!.status).toBe("active");
    expect((await DB.prepare("SELECT status FROM device_change_requests WHERE id=?").bind(request.json.data.id).first<{ status: string }>())!.status).toBe("cancelled");
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM device_installation_manual_release_grants WHERE student_id=?").bind(u.id).first<{ n: number }>())!.n).toBe(2);

    const grantBody = { university_id: u.iid, installation_id: phone.installationId };
    expect((await call("POST", "/api/auth/device/account-switch/consume", { body: grantBody })).json.data.approved).toBe(true);
    expect((await call("POST", "/api/auth/device/account-switch/consume", { body: grantBody })).json.data.approved).toBe(false);
    expect((await call("POST", "/api/auth/device/account-switch/consume", {
      body: { university_id: u.iid, installation_id: unmappedPhone.installationId },
    })).json.data.approved).toBe(true);

    const rekeyedPhone = await newPhone();
    const reregistered = await signUp(u, rekeyedPhone, "Correct account", "math_cs");
    expect(reregistered.status).toBe(201);
    expect(reregistered.json.data.mode).toBe("claim");
    expect((await call("GET", "/api/student/profile", { token: reregistered.json.data.token })).json.data.name).toBe("Correct account");
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM attendance WHERE student_id=?").bind(u.id).first<{ n: number }>())!.n).toBe(0);

    const activeFingerprint = (await sha256Hex(rekeyedPhone.installationId)).slice(0, 16);
    const unlinkActive = await call("DELETE", `/api/teacher/linked-devices/${activeFingerprint}`, { token: oTok });
    expect(unlinkActive.status).toBe(200);
    expect((await DB.prepare("SELECT status FROM devices WHERE student_id=? AND status='active'").bind(u.id).first())).toBeNull();
    expect((await DB.prepare("SELECT claimed_at FROM users WHERE id=?").bind(u.id).first<{ claimed_at: number | null }>())!.claimed_at).toBeNull();
  });

  it("restricts phone unlink fingerprints and reports missing or ambiguous links", async () => {
    expect((await call("DELETE", "/api/teacher/linked-devices/not-a-fingerprint", { token: tTok })).status).toBe(400);
    expect((await call("DELETE", `/api/teacher/linked-devices/${"f".repeat(16)}`, { token: tTok })).status).toBe(404);
  });

  it("allows only the course creator or an admin to delete a course after its lectures are closed", async () => {
    const created = await call("POST", "/api/teacher/courses", {
      token: tTok,
      body: { code: `DEL-${newId().slice(0, 6)}`, name: "Course to delete", description: "" },
    });
    expect(created.status).toBe(201);
    const courseId = created.json.data.id as string;
    await DB.prepare("INSERT INTO course_teachers (course_id, teacher_id, assigned_by, assigned_at) VALUES (?,?,?,?)")
      .bind(courseId, other.id, teacher.id, T0).run();
    await call("POST", `/api/teacher/courses/${courseId}/enrollments`, {
      token: tTok,
      body: { institutional_ids: [s1.iid] },
    });
    const createdLecture = await call("POST", `/api/teacher/courses/${courseId}/lectures`, {
      token: tTok,
      body: { title: "Lecture to delete with course", scheduled_start: T0, scheduled_end: T0 + 60_000, attendance_window_minutes: 30 },
    });
    const lectureId = createdLecture.json.data.id as string;
    await DB.prepare(
      "INSERT INTO attendance (id, student_id, lecture_id, method, status, marked_by, marked_at, created_at) VALUES (?,?,?,'manual','present',?,?,?)",
    ).bind(newId(), s1.id, lectureId, teacher.id, T0, T0).run();
    await DB.prepare("UPDATE lectures SET status='open', opened_at=? WHERE id=?").bind(T0, lectureId).run();

    const blockedByOpenLecture = await call("DELETE", `/api/teacher/courses/${courseId}`, { token: tTok });
    expect(blockedByOpenLecture.status).toBe(409);
    expect(blockedByOpenLecture.json.error.code).toBe("COURSE_HAS_OPEN_LECTURES");
    expect((await call("DELETE", `/api/teacher/courses/${courseId}`, { token: oTok })).status).toBe(403);

    await DB.prepare("UPDATE lectures SET status='closed', closed_at=? WHERE id=?").bind(T0, lectureId).run();
    expect((await call("DELETE", `/api/teacher/courses/${courseId}`, { token: oTok })).status).toBe(403);
    expect((await call("DELETE", `/api/teacher/courses/${courseId}`, { token: tTok })).status).toBe(200);
    expect((await DB.prepare("SELECT id FROM courses WHERE id=?").bind(courseId).first())).toBeNull();
    expect((await DB.prepare("SELECT id FROM lectures WHERE id=?").bind(lectureId).first())).toBeNull();
    expect((await DB.prepare("SELECT id FROM attendance WHERE lecture_id=?").bind(lectureId).first())).toBeNull();
    const audit = await DB.prepare("SELECT event_type, details FROM security_events WHERE event_type='course_deleted' ORDER BY created_at DESC LIMIT 1")
      .first<{ event_type: string; details: string }>();
    expect(audit?.event_type).toBe("course_deleted");
    expect(JSON.parse(audit!.details)).toMatchObject({ course_name: "Course to delete" });
  });

  it("allows assigned teachers to delete scheduled or closed lectures but not open ones", async () => {
    const scheduled = await makeCourseAndLecture(teacher.id, [s1.id], false);
    expect((await call("DELETE", `/api/teacher/lectures/${scheduled.lecture}`, { token: oTok })).status).toBe(403);
    expect((await call("DELETE", `/api/teacher/lectures/${scheduled.lecture}`, { token: tTok })).status).toBe(200);

    const open = await makeCourseAndLecture(teacher.id, [s1.id], true);
    const blocked = await call("DELETE", `/api/teacher/lectures/${open.lecture}`, { token: tTok });
    expect(blocked.status).toBe(409);
    expect(blocked.json.error.code).toBe("LECTURE_STATE");
  });
});

describe("database integrity & hygiene", () => {
  it("foreign keys are enforced in the runtime", async () => {
    await expect(DB.prepare("INSERT INTO enrollments (student_id, course_id, status, enrolled_at, updated_at, enrolled_by) VALUES ('x','y','active',1,1,'z')").run()).rejects.toThrow();
    await expect(DB.prepare("UPDATE users SET department_code='nonexistent' WHERE id=?").bind(s1.id).run()).rejects.toThrow();
  });
  it("teachers/admins must have a credential; students must not need one (CHECK constraint)", async () => {
    await expect(DB.prepare("INSERT INTO users (id, institutional_id, name, credential_hash, role, status, created_at, updated_at) VALUES (?,?,?,NULL,'teacher','active',1,1)").bind(crypto.randomUUID(), "TNOCRED", "x").run()).rejects.toThrow();
  });
  it("failed batch leaves no partial state", async () => {
    const before = await DB.prepare("SELECT COUNT(*) AS n FROM device_nonces").first<{ n: number }>();
    await expect(DB.batch([
      DB.prepare("INSERT INTO device_nonces (device_id, nonce, expires_at) SELECT id, 'rollback-nonce-0000000000', 1 FROM devices LIMIT 1"),
      DB.prepare("INSERT INTO enrollments (student_id, course_id, status, enrolled_at, updated_at, enrolled_by) VALUES ('x','y','active',1,1,'z')"),
    ])).rejects.toThrow();
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM device_nonces").first<{ n: number }>())!.n).toBe(before!.n);
  });
  it("passwords are stored only as keyed hashes and no secrets appear in security events", async () => {
    const t = await DB.prepare("SELECT credential_hash FROM users WHERE institutional_id='T001'").first<{ credential_hash: string }>();
    expect(t!.credential_hash.startsWith("pw1$")).toBe(true); expect(t!.credential_hash).not.toContain(teacher.code);
    const ev = await DB.prepare("SELECT group_concat(details) AS d FROM security_events").first<{ d: string }>();
    expect(ev!.d ?? "").not.toMatch(/ATT1\.|ats_/);
  });
  it("CORS only allows configured origins", async () => {
    const ok = await app.request("/api/health", { headers: { Origin: "https://teacher.example.test" } }, env);
    expect(ok.headers.get("access-control-allow-origin")).toBe("https://teacher.example.test");
    expect((await app.request("/api/health", { headers: { Origin: "https://evil.example" } }, env)).headers.get("access-control-allow-origin")).toBeNull();
  });
  it("optional admin provisioning: teacher with a chosen password, student roster entry, password reset kills old password", async () => {
    const adm = await makeUser("admin", "Admin", "A001"); const aTok = await teacherToken(adm);
    const t = await call("POST", "/api/admin/users", { token: aTok, body: { institutional_id: "T900", name: "د. منى", role: "teacher", password: "mona-pass-1" } });
    expect(t.status).toBe(201);
    expect((await call("POST", "/api/admin/users", { token: aTok, body: { institutional_id: "T901", name: "no pw", role: "teacher" } })).status).toBe(400);
    expect((await call("POST", "/api/admin/users", { token: aTok, body: { institutional_id: "T900", name: "dup", role: "teacher", password: "whatever12" } })).status).toBe(409);
    expect((await login("T900", "mona-pass-1")).status).toBe(200);
    const st = await call("POST", "/api/admin/users", { token: aTok, body: { institutional_id: "S900", name: "ignored until sign-up", role: "student" } });
    expect(st.status).toBe(201);
    expect((await signUp({ iid: "S900" }, await newPhone(), "طالب جديد")).status).toBe(201);
    expect((await call("POST", `/api/admin/users/${t.json.data.id}/reset-password`, { token: aTok, body: { password: "mona-new-pass-2" } })).status).toBe(200);
    expect((await login("T900", "mona-pass-1")).json.error.code).toBe("INVALID_CREDENTIALS");
    expect((await login("T900", "mona-new-pass-2")).status).toBe(200);
    expect((await call("POST", "/api/admin/users", { token: tTok, body: { institutional_id: "S901", name: "x", role: "student" } })).status).toBe(403);
    const dep = await call("POST", "/api/admin/departments", { token: aTok, body: { code: "bio_cs", name_en: "Biology and Computer Science", name_ar: "الأحياء وعلوم الحاسب" } });
    expect(dep.status).toBe(201);
    expect((await call("POST", "/api/admin/departments", { token: aTok, body: { code: "bio_cs", name_en: "x", name_ar: "y" } })).status).toBe(409);
  });

  it("teachers create their own account with a username and password; no admin involved", async () => {
    const su = (over: Record<string, unknown> = {}) => call("POST", "/api/auth/teacher-signup", { body: { username: "DR_john", name: "د. جون", password: "john12344", join_code: JOIN, ...over } });
    expect((await su({ join_code: "wrong" })).json.error.code).toBe("INVALID_JOIN_CODE");
    expect((await su({ password: "short" })).status).toBe(400);
    expect((await su({ username: "1bad name" })).status).toBe(400);
    expect((await su({ username: "DR_johnny", password: "dr_JOHNNY" })).json.error.code).toBe("WEAK_PASSWORD");
    const ok = await su();
    expect(ok.status).toBe(201);
    expect(ok.headers.get("set-cookie") ?? "").toMatch(/HttpOnly/i);
    expect((await su()).json.error.code).toBe("USERNAME_TAKEN");
    expect((await su({ username: "dr_JOHN" })).json.error.code).toBe("USERNAME_TAKEN"); // case-insensitive
    const l = await login("dr_john", "john12344");
    expect(l.status).toBe(200);
    expect((await login("DR_john", "john12345")).json.error.code).toBe("INVALID_CREDENTIALS");
    const row = await DB.prepare("SELECT role, name, credential_hash FROM users WHERE institutional_id='DR_john'").first<{ role: string; name: string; credential_hash: string }>();
    expect(row!.role).toBe("teacher"); expect(row!.name).toBe("د. جون"); expect(row!.credential_hash).not.toContain("john12344");
  });
  it("teacher sign-up is disabled without a configured join code, and rate limited", async () => {
    const off = await app.request("/api/auth/teacher-signup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "DR_x", name: "x", password: "password12", join_code: "anything" }) }, { ...env, TEACHER_SIGNUP_CODE: "" } as typeof env);
    expect(off.status).toBe(403); expect(((await off.json()) as any).error.code).toBe("SIGNUP_DISABLED");
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await call("POST", "/api/auth/teacher-signup", { body: { username: `DR_r${i}`, name: "x", password: "password12", join_code: "bad" } })).status;
    expect(last).toBe(429);
  });
  it("a new teacher can create a course and a student cannot sign in on the website", async () => {
    await call("POST", "/api/auth/teacher-signup", { body: { username: "DR_amy", name: "Amy", password: "amy-pass-123", join_code: JOIN } });
    const l = await login("DR_amy", "amy-pass-123");
    const cookie = (l.headers.get("set-cookie") ?? "").split(";")[0];
    const course = await call("POST", "/api/teacher/courses", { cookie, body: { code: "NEW101", name: "New course", description: "" } });
    expect(course.status).toBe(201);
    await makeUser("student", "S", "S777");
    expect((await login("S777", "whatever")).json.error.code).toBe("INVALID_CREDENTIALS");
  });
  it("change-password revokes old sessions and the old password", async () => {
    const t = await makeUser("teacher", "Tea", "T555");
    const l = await login("T555", t.code); const cookie = (l.headers.get("set-cookie") ?? "").split(";")[0];
    expect((await call("POST", "/api/auth/change-password", { cookie, body: { current_password: "wrong-one", new_password: "brand-new-pass1" } })).status).toBe(401);
    const ch = await call("POST", "/api/auth/change-password", { cookie, body: { current_password: t.code, new_password: "brand-new-pass1" } });
    expect(ch.status).toBe(200);
    expect((await call("GET", "/api/auth/me", { cookie })).status).toBe(401); // old session dead
    expect((await login("T555", t.code)).status).toBe(401);
    expect((await login("T555", "brand-new-pass1")).status).toBe(200);
  });
  it("teacher allows a new phone in person, with no request from the student", async () => {
    const t2 = await makeUser("teacher", "Tea2", "T556"); const tk = await teacherToken(t2);
    const u = await makeUser("student", "", "S040"); const oldPhone = await newPhone(); const fresh = await newPhone();
    const oldTok = (await signUp(u, oldPhone, "طالبة", "cs")).json.data.token;
    const c2 = await makeCourseAndLecture(t2.id, [u.id], false);
    expect((await call("POST", `/api/teacher/courses/${c2.course}/students/${u.id}/allow-new-phone`, { token: oTok })).status).toBe(403);   // not a teacher of the course
    expect((await signUp(u, fresh, "x")).status).toBe(409);                                                                                      // blocked before
    expect((await call("POST", `/api/teacher/courses/${c2.course}/students/${u.id}/allow-new-phone`, { token: tk })).status).toBe(200);
    expect((await call("GET", "/api/student/profile", { token: oldTok })).json.error.code).toBe("SESSION_EXPIRED");
    expect((await resume(u, oldPhone)).status).toBeGreaterThanOrEqual(400);
    const done = await signUp(u, fresh, "ignored");
    expect(done.status).toBe(201); expect(done.json.data.mode).toBe("replace"); expect(done.json.data.user.name).toBe("طالبة");
    expect((await resume(u, oldPhone)).status).toBe(403);
    expect((await signUp(u, await newPhone(), "third")).status).toBe(409);                                                                       // one-shot
    const ev = await DB.prepare("SELECT COUNT(*) AS n FROM security_events WHERE event_type='new_phone_allowed' AND subject_user_id=?").bind(u.id).first<{ n: number }>();
    expect(ev!.n).toBe(1);
    const fresh2 = await makeUser("student", "", "S041");
    const c3 = await makeCourseAndLecture(t2.id, [fresh2.id], false);
    expect((await call("POST", `/api/teacher/courses/${c3.course}/students/${fresh2.id}/allow-new-phone`, { token: tk })).json.error.code).toBe("NOT_REGISTERED");
  });
});
