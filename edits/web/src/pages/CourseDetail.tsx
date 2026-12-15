import { useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { useApi } from "../lib/useApi";
import { api, type ApiError } from "../lib/api";
import { useI18n } from "../i18n/I18nProvider";
import { Badge, Btn, Card, Empty, ErrorBox, Field, Input, Loading, Td, Th } from "../components/ui";

interface Dept { code: string; name_en: string; name_ar: string }
interface Student { id: string; institutional_id: string; name: string; claimed: number; department_code: string | null; department_en: string | null; department_ar: string | null }
interface Lecture { id: string; title: string; status: "scheduled" | "open" | "closed"; scheduled_start: number; present_count: number }

/** `datetime-local` gives a local wall-clock string; convert to UTC epoch ms for the API. */
const toMs = (v: string) => new Date(v).getTime();
const nowLocalInput = (offsetMin = 0) => { const d = new Date(Date.now() + offsetMin * 60000); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };

export function CourseDetail() {
  const { id = "" } = useParams();
  const { t, fmt, num, lang } = useI18n();
  const depts = useApi<Dept[]>("/departments");
  const [dept, setDept] = useState("");
  const course = useApi<{ id: string; code: string; name: string; description: string; teachers: { id: string; name: string }[] }>(`/teacher/courses/${id}`);
  const [search, setSearch] = useState(""); const [page, setPage] = useState(1);
  const students = useApi<Student[]>(`/teacher/courses/${id}/students?page=${page}&page_size=20&search=${encodeURIComponent(search)}${dept ? `&department=${encodeURIComponent(dept)}` : ""}`);
  const lectures = useApi<Lecture[]>(`/teacher/courses/${id}/lectures`, 15000);
  const [ids, setIds] = useState(""); const [msg, setMsg] = useState(""); const [err, setErr] = useState<ApiError | null>(null);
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
  const resetReg = async (sid: string) => { if (!confirm(t("confirmResetRegistration"))) return; setErr(null); try { await api.post(`/teacher/courses/${id}/students/${sid}/reset-registration`); await students.reload(); } catch (x) { setErr(x as ApiError); } };
  const allowPhone = async (sid: string) => { if (!confirm(t("confirmAllowNewPhone"))) return; setErr(null); try { await api.post(`/teacher/courses/${id}/students/${sid}/allow-new-phone`); setMsg(t("newPhoneAllowed")); await students.reload(); } catch (x) { setErr(x as ApiError); } };
  const deptName = (s: Student) => (lang === "ar" ? s.department_ar : s.department_en) ?? "—";
  const remove = async (sid: string) => { setErr(null); try { await api.del(`/teacher/courses/${id}/enrollments/${sid}`); await students.reload(); } catch (x) { setErr(x as ApiError); } };
  const createLecture = async (e: FormEvent) => {
    e.preventDefault(); setErr(null);
    try { await api.post(`/teacher/courses/${id}/lectures`, { title: lec.title, scheduled_start: toMs(lec.start), scheduled_end: toMs(lec.end), attendance_window_minutes: Number(lec.window) }); setLec({ ...lec, title: "" }); await lectures.reload(); }
    catch (x) { setErr(x as ApiError); }
  };
  const tone = (s: Lecture["status"]) => (s === "open" ? "green" : s === "closed" ? "slate" : "amber");

  if (course.loading) return <Loading />;
  if (course.error) return <ErrorBox error={course.error} onRetry={course.reload} />;
  const c = course.data!;
  return (
    <>
      <h1 className="text-xl font-bold"><span className="ltr">{c.code}</span> — {c.name}</h1>
      <ErrorBox error={err} />
      <div className="grid gap-4 lg:grid-cols-2">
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
            <Link key={l.id} to={`/lectures/${l.id}`} className="flex items-center justify-between rounded-lg px-2 py-2 hover:bg-slate-50">
              <span>{l.title}<br /><span className="text-xs text-slate-500">{fmt(l.scheduled_start)}</span></span>
              <span className="flex items-center gap-2 text-sm"><span>{num(l.present_count)}</span><Badge tone={tone(l.status)}>{t(l.status)}</Badge></span>
            </Link>))}
        </Card>
        <Card>
          <h2 className="mb-2 font-semibold">{t("students")}</h2>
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
            <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><Th>{t("studentId")}</Th><Th>{t("name")}</Th><Th>{t("department")}</Th><Th /></tr></thead>
              <tbody>{students.data.map((s) => (<tr key={s.id} className="border-t border-slate-100"><Td><span className="ltr">{s.institutional_id}</span></Td><Td>{s.claimed ? s.name : <Badge tone="amber">{t("notSignedUp")}</Badge>}</Td><Td>{deptName(s)}</Td><Td><span className="flex flex-wrap gap-2">{s.claimed ? <Btn variant="ghost" onClick={() => void allowPhone(s.id)}>{t("allowNewPhone")}</Btn> : null}{s.claimed ? <Btn variant="ghost" onClick={() => void resetReg(s.id)}>{t("resetRegistration")}</Btn> : null}<Btn variant="ghost" onClick={() => void remove(s.id)}>{t("remove")}</Btn></span></Td></tr>))}</tbody></table></div>)}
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
