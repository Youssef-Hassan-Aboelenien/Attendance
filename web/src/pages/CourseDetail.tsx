import { useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useApi } from "../lib/useApi";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../i18n/I18nProvider";
import { Badge, Btn, Card, Empty, ErrorBox, Field, Input, Loading, Td, Th } from "../components/ui";
import type { GradebookData } from "../lib/workbooks";
import type { RosterColumnCandidate } from "../lib/workbooks";

interface Dept { code: string; name_en: string; name_ar: string }
interface Student { id: string; institutional_id: string; name: string; roster_name: string | null; claimed: number; department_code: string | null; department_en: string | null; department_ar: string | null; attended_lectures: number; total_lectures: number }
interface Lecture { id: string; title: string; status: "scheduled" | "open" | "closed"; scheduled_start: number; present_count: number }
interface RosterReviewRow { key: number; institutional_id: string; name: string }

/** `datetime-local` gives a local wall-clock string; convert to UTC epoch ms for the API. */
const toMs = (v: string) => new Date(v).getTime();
const nowLocalInput = (offsetMin = 0) => { const d = new Date(Date.now() + offsetMin * 60000); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };

export function CourseDetail() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { t, fmt, num, lang } = useI18n();
  const depts = useApi<Dept[]>("/departments");
  const [dept, setDept] = useState("");
  const course = useApi<{ id: string; code: string; name: string; description: string; created_by: string; teachers: { id: string; name: string }[] }>(`/teacher/courses/${id}`);
  const [search, setSearch] = useState(""); const [page, setPage] = useState(1);
  const students = useApi<Student[]>(`/teacher/courses/${id}/students?page=${page}&page_size=20&search=${encodeURIComponent(search)}${dept ? `&department=${encodeURIComponent(dept)}` : ""}`, 15000);
  const lectures = useApi<Lecture[]>(`/teacher/courses/${id}/lectures`, 15000);
  const gradebook = useApi<GradebookData>(`/teacher/courses/${id}/gradebook`);
  const [ids, setIds] = useState(""); const [msg, setMsg] = useState(""); const [err, setErr] = useState<ApiError | null>(null);
  const [fileError, setFileError] = useState("");
  const [importBusy, setImportBusy] = useState(false);
  const [rosterDraft, setRosterDraft] = useState<RosterReviewRow[] | null>(null);
  const [rosterCandidates, setRosterCandidates] = useState<RosterColumnCandidate[]>([]);
  const [selectedRosterCandidate, setSelectedRosterCandidate] = useState("");
  const [rosterWorkbook, setRosterWorkbook] = useState<ArrayBuffer | null>(null);
  const rosterRowKey = useRef(0);
  const [deletingCourse, setDeletingCourse] = useState(false);
  const [deletingLecture, setDeletingLecture] = useState<string | null>(null);
  const [lec, setLec] = useState({ title: "", start: nowLocalInput(), end: nowLocalInput(90), window: 30 });

  const enroll = async (e: FormEvent) => {
    e.preventDefault(); setErr(null); setMsg("");
    const list = ids.split(/[\s,،;]+/).map((s) => s.trim()).filter(Boolean);
    if (list.length === 0) return;
    try {
      const r = await api.post<{ enrolled: string[]; created_placeholders?: string[]; not_found: string[] }>(`/teacher/courses/${id}/enrollments`, { institutional_ids: list });
      setMsg(`${num(r.enrolled.length)} ${t("rosterResult")} · ${num(r.created_placeholders?.length ?? 0)} ${t("newIds")}` + (r.not_found.length ? `  ·  ✗ ${r.not_found.join(", ")}` : "")); setIds(""); await students.reload();
    } catch (x) { setErr(x as ApiError); }
  };
  const importRoster = async (file: File) => {
    setErr(null); setFileError(""); setMsg(""); setImportBusy(true);
    try {
      const { detectRosterColumns, parseRosterWorkbook } = await import("../lib/workbooks");
      const buffer = await file.arrayBuffer();
      const candidates = detectRosterColumns(buffer);
      const selected = candidates.length === 1 ? candidates[0] : undefined;
      const roster = selected ? parseRosterWorkbook(buffer, selected.key) : [];
      setRosterWorkbook(buffer);
      setRosterCandidates(candidates);
      setSelectedRosterCandidate(selected?.key ?? "");
      setRosterDraft(roster.map((student) => ({
        key: ++rosterRowKey.current,
        institutional_id: student.institutional_id,
        name: student.name ?? "",
      })));
    } catch (error) {
      if (error instanceof ApiError) setErr(error);
      else setFileError(error instanceof Error ? error.message : t("workbookImportFailed"));
    } finally {
      setImportBusy(false);
    }
  };
  const chooseRosterColumns = async (candidateKey: string) => {
    setSelectedRosterCandidate(candidateKey);
    setFileError("");
    if (!rosterWorkbook || !candidateKey) return;
    try {
      const { parseRosterWorkbook } = await import("../lib/workbooks");
      const roster = parseRosterWorkbook(rosterWorkbook, candidateKey);
      setRosterDraft(roster.map((student) => ({
        key: ++rosterRowKey.current,
        institutional_id: student.institutional_id,
        name: student.name ?? "",
      })));
    } catch (error) {
      setFileError(error instanceof Error ? error.message : t("workbookImportFailed"));
    }
  };
  const updateRosterRow = (key: number, patch: Partial<Pick<RosterReviewRow, "institutional_id" | "name">>) => {
    setRosterDraft((rows) => (rows ?? []).map((row) => row.key === key ? { ...row, ...patch } : row));
  };
  const addRosterRow = () => setRosterDraft((rows) => [...(rows ?? []), {
    key: ++rosterRowKey.current,
    institutional_id: "",
    name: "",
  }]);
  const confirmRosterImport = async () => {
    setErr(null); setFileError(""); setMsg("");
    const rows = rosterDraft ?? [];
    const seen = new Set<string>();
    for (const [index, row] of rows.entries()) {
      const studentId = row.institutional_id.trim();
      if (!/^[A-Za-z0-9._-]{1,40}$/.test(studentId)) {
        setFileError(`${t("invalidRosterId")} ${index + 1}.`);
        return;
      }
      if (row.name.trim().length > 200 || /[\u0000-\u001f\u007f]/.test(row.name)) {
        setFileError(`${t("invalidRosterName")} ${index + 1}.`);
        return;
      }
      const normalized = studentId.toLocaleLowerCase();
      if (seen.has(normalized)) {
        setFileError(`${t("duplicateRosterId")} ${studentId}.`);
        return;
      }
      seen.add(normalized);
    }
    if (!rows.length) {
      setFileError(t("emptyRosterReview"));
      return;
    }
    setImportBusy(true);
    try {
      const roster = rows.map(({ institutional_id, name }) => ({
        institutional_id: institutional_id.trim(),
        ...(name.trim() ? { name: name.trim() } : {}),
      }));
      const result = await api.post<{ enrolled: string[]; created_placeholders: string[]; named_students: number; not_found: string[] }>(
        `/teacher/courses/${id}/enrollments`,
        { students: roster },
      );
      setMsg(`${num(result.enrolled.length)} ${t("rosterResult")} · ${num(result.named_students)} ${t("namedStudents")} · ${num(result.created_placeholders.length)} ${t("newIds")}`);
      setRosterDraft(null);
      setRosterCandidates([]);
      setSelectedRosterCandidate("");
      setRosterWorkbook(null);
      await Promise.all([students.reload(), gradebook.reload()]);
    } catch (error) {
      if (error instanceof ApiError) setErr(error);
      else setFileError(error instanceof Error ? error.message : t("workbookImportFailed"));
    } finally {
      setImportBusy(false);
    }
  };
  const importGradebook = async (file: File) => {
    setErr(null); setFileError(""); setMsg(""); setImportBusy(true);
    try {
      const { parseGradebookWorkbook, resolveGradebookStudentIds } = await import("../lib/workbooks");
      const parsed = parseGradebookWorkbook(await file.arrayBuffer(), id);
      if (!gradebook.data) throw new Error(t("workbookImportFailed"));
      const entries = resolveGradebookStudentIds(parsed.entries, gradebook.data.students);
      const result = await api.post<{ imported_entries: number }>(`/teacher/courses/${id}/gradebook/import`, {
        courseId: parsed.courseId,
        entries,
      });
      setMsg(`${num(result.imported_entries)} ${t("gradebookEntriesImported")}`);
      await Promise.all([gradebook.reload(), students.reload(), lectures.reload()]);
    } catch (error) {
      if (error instanceof ApiError) setErr(error);
      else setFileError(error instanceof Error ? error.message : t("workbookImportFailed"));
    } finally {
      setImportBusy(false);
    }
  };
  const exportGradebook = async (studentId?: string) => {
    if (!gradebook.data) return;
    setFileError("");
    try {
      const { downloadGradebook } = await import("../lib/workbooks");
      downloadGradebook(gradebook.data, studentId);
    } catch (error) {
      setFileError(error instanceof Error ? error.message : t("workbookImportFailed"));
    }
  };
  const exportRosterTemplate = async () => {
    try {
      const { downloadRosterTemplate } = await import("../lib/workbooks");
      downloadRosterTemplate();
    } catch (error) {
      setFileError(error instanceof Error ? error.message : t("workbookImportFailed"));
    }
  };
  const resetReg = async (sid: string) => { if (!confirm(t("confirmResetRegistration"))) return; setErr(null); try { await api.post(`/teacher/courses/${id}/students/${sid}/reset-registration`); await students.reload(); } catch (x) { setErr(x as ApiError); } };
  const allowPhone = async (sid: string) => { if (!confirm(t("confirmAllowNewPhone"))) return; setErr(null); try { await api.post(`/teacher/courses/${id}/students/${sid}/allow-new-phone`); setMsg(t("newPhoneAllowed")); await students.reload(); } catch (x) { setErr(x as ApiError); } };
  const deptName = (s: Student) => (lang === "ar" ? s.department_ar : s.department_en) ?? "—";
  const remove = async (sid: string) => { setErr(null); try { await api.del(`/teacher/courses/${id}/enrollments/${sid}`); await students.reload(); } catch (x) { setErr(x as ApiError); } };
  const createLecture = async (e: FormEvent) => {
    e.preventDefault(); setErr(null);
    try { await api.post(`/teacher/courses/${id}/lectures`, { title: lec.title, scheduled_start: toMs(lec.start), scheduled_end: toMs(lec.end), attendance_window_minutes: Number(lec.window) }); setLec({ ...lec, title: "" }); await lectures.reload(); }
    catch (x) { setErr(x as ApiError); }
  };
  const deleteCourse = async () => {
    if (!window.confirm(t("confirmDeleteCourse"))) return;
    setErr(null);
    setDeletingCourse(true);
    try {
      await api.del(`/teacher/courses/${id}`);
      navigate("/courses", { replace: true });
    } catch (x) {
      setErr(x as ApiError);
    } finally {
      setDeletingCourse(false);
    }
  };
  const deleteLecture = async (lecture: Lecture) => {
    if (!window.confirm(`${t("confirmDeleteLecture")} ${lecture.title}?`)) return;
    setErr(null);
    setDeletingLecture(lecture.id);
    try {
      await api.del(`/teacher/lectures/${lecture.id}`);
      await lectures.reload();
    } catch (x) {
      setErr(x as ApiError);
    } finally {
      setDeletingLecture(null);
    }
  };
  const tone = (s: Lecture["status"]) => (s === "open" ? "green" : s === "closed" ? "slate" : "amber");

  if (course.loading) return <Loading />;
  if (course.error) return <ErrorBox error={course.error} onRetry={course.reload} />;
  const c = course.data!;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold"><span className="ltr">{c.code}</span> — {c.name}</h1>
        {(user?.role === "admin" || c.created_by === user?.id) && (
          <Btn variant="danger" disabled={deletingCourse} onClick={() => void deleteCourse()}>{t("deleteCourse")}</Btn>
        )}
      </div>
      <ErrorBox error={err} />
      {fileError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{fileError}</p>}
      {msg && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{msg}</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="lg:col-span-2">
          <div className="mb-3">
            <h2 className="font-semibold">{t("gradebook")}</h2>
            <p className="mt-1 text-sm text-slate-600">{t("gradebookHelp")}</p>
          </div>
          {gradebook.loading ? <Loading /> : gradebook.error ? <ErrorBox error={gradebook.error} onRetry={gradebook.reload} /> : (
            <div className="flex flex-wrap gap-2">
              <Btn disabled={importBusy || !gradebook.data} onClick={() => void exportGradebook()}>{t("exportCourseGradebook")}</Btn>
              <label className="inline-flex cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium hover:bg-slate-100">
                {importBusy ? t("importingWorkbook") : t("importGradebook")}
                <input
                  type="file"
                  accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  className="sr-only"
                  disabled={importBusy}
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    if (file) void importGradebook(file);
                    event.currentTarget.value = "";
                  }}
                />
              </label>
            </div>
          )}
        </Card>
        <Card>
          <h2 className="mb-2 font-semibold">{t("lectures")}</h2>
          <form onSubmit={createLecture} className="mb-4 grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2"><Field label={t("title")}><Input value={lec.title} onChange={(e) => setLec({ ...lec, title: e.target.value })} required maxLength={200} /></Field></div>
            <Field label={t("start")}><Input type="datetime-local" value={lec.start} onChange={(e) => setLec({ ...lec, start: e.target.value })} required dir="ltr" /></Field>
            <Field label={t("end")}><Input type="datetime-local" value={lec.end} onChange={(e) => setLec({ ...lec, end: e.target.value })} required dir="ltr" /></Field>
            <Field label={t("attendanceWindow")}><Input type="number" min={1} max={480} value={lec.window} onChange={(e) => setLec({ ...lec, window: Number(e.target.value) })} required dir="ltr" /></Field>
            <div className="flex items-end"><Btn type="submit" className="w-full">{t("newLecture")}</Btn></div>
          </form>
          {lectures.loading ? <Loading /> : !lectures.data?.length ? <Empty /> : lectures.data.map((l) => (
            <div key={l.id} className="flex items-center justify-between gap-2 rounded-lg px-2 py-2 hover:bg-slate-50">
              <Link to={`/lectures/${l.id}`} className="flex min-w-0 flex-1 items-center justify-between gap-2">
                <span>{l.title}<br /><span className="text-xs text-slate-500">{fmt(l.scheduled_start)}</span></span>
                <span className="flex items-center gap-2 text-sm"><span>{num(l.present_count)}</span><Badge tone={tone(l.status)}>{t(l.status)}</Badge></span>
              </Link>
              {l.status !== "open" && <Btn variant="ghost" disabled={deletingLecture === l.id} onClick={() => void deleteLecture(l)}>{t("delete")}</Btn>}
            </div>))}
        </Card>
        <Card>
          <h2 className="mb-2 font-semibold">{t("students")}</h2>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Btn variant="ghost" onClick={() => void exportRosterTemplate()}>{t("downloadRosterTemplate")}</Btn>
            <label className="inline-flex cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium hover:bg-slate-100">
              {importBusy ? t("importingWorkbook") : t("importRosterWorkbook")}
              <input
                type="file"
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                className="sr-only"
                disabled={importBusy}
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  if (file) void importRoster(file);
                  event.currentTarget.value = "";
                }}
              />
            </label>
          </div>
          {rosterDraft !== null && (
            <section className="mb-4 rounded-xl border border-indigo-100 bg-indigo-50/60 p-4" aria-label={t("reviewRoster")}>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-semibold text-slate-800">{t("reviewRoster")}</h3>
                  <p className="text-sm text-slate-600">{t("reviewRosterHelp")}</p>
                </div>
                <Btn variant="ghost" type="button" onClick={addRosterRow}>{t("addRosterRow")}</Btn>
              </div>
              {rosterCandidates.length > 1 && (
                <div className="mb-3 max-w-2xl">
                  <Field label={t("chooseRosterColumns")}>
                    <select
                      value={selectedRosterCandidate}
                      onChange={(event) => void chooseRosterColumns(event.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    >
                      <option value="" disabled>{t("chooseRosterColumns")}</option>
                      {rosterCandidates.map((candidate) => (
                        <option key={candidate.key} value={candidate.key}>
                          {candidate.idLabel} → {candidate.nameLabel} · {candidate.matches} {t("detectedRows")}
                          {candidate.likelySerial ? ` · ${t("likelySerialColumn")}` : ""}
                          {` · ${candidate.exampleId} → ${candidate.exampleText}`}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <p className="mt-1 text-xs text-slate-600">{t("chooseRosterColumnsHelp")}</p>
                </div>
              )}
              <div className="max-h-80 overflow-auto rounded-lg border border-slate-200 bg-white">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-slate-50"><tr><Th>{t("studentId")}</Th><Th>{t("name")} ({t("optional")})</Th><Th /></tr></thead>
                  <tbody>
                    {!rosterDraft.length && <tr><td colSpan={3} className="px-3 py-2 text-center text-slate-500">{t("noRosterRowsDetected")}</td></tr>}
                    {rosterDraft.map((row) => (
                      <tr key={row.key} className="border-t border-slate-100">
                        <Td><Input aria-label={`${t("studentId")} ${row.key}`} value={row.institutional_id} onChange={(event) => updateRosterRow(row.key, { institutional_id: event.target.value })} dir="ltr" /></Td>
                        <Td><Input aria-label={`${t("name")} ${row.key}`} value={row.name} onChange={(event) => updateRosterRow(row.key, { name: event.target.value })} /></Td>
                        <Td><Btn variant="ghost" type="button" onClick={() => setRosterDraft((rows) => (rows ?? []).filter((entry) => entry.key !== row.key))}>{t("removeRow")}</Btn></Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Btn type="button" disabled={importBusy} onClick={() => void confirmRosterImport()}>{importBusy ? t("importingWorkbook") : t("confirmRosterImport")}</Btn>
                <Btn variant="ghost" type="button" disabled={importBusy} onClick={() => {
                  setRosterDraft(null);
                  setRosterCandidates([]);
                  setSelectedRosterCandidate("");
                  setRosterWorkbook(null);
                  setFileError("");
                }}>{t("cancel")}</Btn>
              </div>
            </section>
          )}
          <form onSubmit={enroll} className="mb-4 space-y-2">
            <Field label={`${t("enrollStudents")} — ${t("enrollHint")}`}><textarea value={ids} onChange={(e) => setIds(e.target.value)} rows={2} dir="ltr" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" /></Field>
            <div className="flex items-center gap-3"><Btn type="submit">{t("enroll")}</Btn><span className="text-sm text-slate-600">{msg}</span></div>
          </form>
          <div className="mb-2 flex flex-wrap gap-2">
            <Input placeholder={t("search")} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} className="max-w-xs" />
            <select value={dept} onChange={(e) => { setDept(e.target.value); setPage(1); }} aria-label={t("department")} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">
              <option value="">{t("allDepartments")}</option>
              {depts.data?.map((d) => <option key={d.code} value={d.code}>{lang === "ar" ? d.name_ar : d.name_en}</option>)}
            </select>
          </div>
          {students.loading ? <Loading /> : !students.data?.length ? <Empty /> : (
            <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><Th>{t("studentId")}</Th><Th>{t("name")}</Th><Th>{t("score")}</Th><Th>{t("department")}</Th><Th /></tr></thead>
              <tbody>{students.data.map((s) => (<tr key={s.id} className="border-t border-slate-100"><Td><span className="ltr">{s.institutional_id}</span></Td><Td>{s.claimed ? s.name : <span className="flex flex-col items-start gap-1">{s.roster_name ?? s.name}<Badge tone="amber">{t("notSignedUp")}</Badge></span>}</Td><Td><span className="ltr">{num(s.attended_lectures)}/{num(s.total_lectures)}</span></Td><Td>{deptName(s)}</Td><Td><span className="flex flex-wrap gap-2">{s.claimed ? <Btn variant="ghost" onClick={() => void allowPhone(s.id)}>{t("allowNewPhone")}</Btn> : null}{s.claimed ? <Btn variant="ghost" onClick={() => void resetReg(s.id)}>{t("resetRegistration")}</Btn> : null}<Btn variant="ghost" disabled={!gradebook.data} onClick={() => void exportGradebook(s.id)}>{t("exportStudentGradebook")}</Btn><Btn variant="ghost" onClick={() => void remove(s.id)}>{t("remove")}</Btn></span></Td></tr>))}</tbody></table></div>)}
          <div className="mt-3 flex items-center gap-2">
            <Btn variant="ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>{t("previous")}</Btn>
            <span className="text-sm text-slate-500">{t("page")} {num(page)}</span>
            <Btn variant="ghost" disabled={!students.data || students.data.length < 20} onClick={() => setPage(page + 1)}>{t("next")}</Btn>
          </div>
        </Card>
      </div>
    </>
  );
}
