import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";
import { api, downloadCsv, type ApiError, type QrResponse } from "../lib/api";
import { QrController, remainingMs, type QrState } from "../lib/qrController";
import { useApi } from "../lib/useApi";
import { useI18n } from "../i18n/I18nProvider";
import { Badge, Btn, Card, Empty, ErrorBox, Input, Loading, Td, Th } from "../components/ui";

interface Lecture { id: string; title: string; status: "scheduled" | "open" | "closed"; course_id: string; course_code: string; course_name: string; present_count: number; enrolled_count: number }
interface Att { lecture_status: string; enrolled_count: number; present_count: number; records: { student_id: string; institutional_id: string; name: string; department_en: string | null; department_ar: string | null; method: "qr" | "manual"; marked_at: number }[] }
interface Student { id: string; institutional_id: string; name: string }

const POLL_MS = 5000; // configurable polling interval for the live table

export function LectureLive() {
  const { id = "" } = useParams();
  const { t, fmt, num, err, lang } = useI18n();
  const lecture = useApi<Lecture>(`/teacher/lectures/${id}`);
  const att = useApi<Att>(`/teacher/lectures/${id}/attendance`, POLL_MS);
  const [actionErr, setActionErr] = useState<ApiError | null>(null);
  const status = att.data?.lecture_status ?? lecture.data?.status;

  const start = async () => { setActionErr(null); try { await api.post(`/teacher/lectures/${id}/start`); await lecture.reload(); await att.reload(); } catch (e) { setActionErr(e as ApiError); } };
  const close = async () => { if (!confirm(t("confirmClose"))) return; setActionErr(null); try { await api.post(`/teacher/lectures/${id}/close`); await lecture.reload(); await att.reload(); } catch (e) { setActionErr(e as ApiError); } };

  if (lecture.loading) return <Loading />;
  if (lecture.error) return <ErrorBox error={lecture.error} onRetry={lecture.reload} />;
  const l = lecture.data!;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><Link to={`/courses/${l.course_id}`} className="text-sm text-indigo-700 hover:underline"><span className="ltr">{l.course_code}</span> — {l.course_name}</Link><h1 className="text-xl font-bold">{l.title}</h1></div>
        <div className="flex gap-2">
          {status === "scheduled" && <Btn onClick={() => void start()}>{t("startLecture")}</Btn>}
          {status === "open" && <Btn variant="danger" onClick={() => void close()}>{t("closeLecture")}</Btn>}
          <Btn variant="ghost" onClick={() => void downloadCsv(`/teacher/lectures/${id}/attendance.csv`, `attendance-${id}.csv`).catch((e) => setActionErr(e))}>{t("exportCsv")}</Btn>
        </div>
      </div>
      <ErrorBox error={actionErr} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,420px)_1fr]">
        {status === "open" ? <QrPanel lectureId={id} onClosed={() => { void lecture.reload(); void att.reload(); }} />
          : <Card><Badge tone={status === "closed" ? "slate" : "amber"}>{t((status ?? "scheduled") as "scheduled" | "closed")}</Badge>{status === "closed" && <p className="mt-2 text-sm text-slate-600">{t("lectureClosed")}</p>}</Card>}
        <Card>
          <div className="mb-2 flex items-center justify-between">
            <h2 className="font-semibold">{t("present")}: {num(att.data?.present_count ?? 0)} {t("presentOf")} {num(att.data?.enrolled_count ?? 0)}</h2>
            <span className="text-xs text-slate-500">{t("pollEvery")}</span>
          </div>
          <ErrorBox error={att.error} onRetry={att.reload} />
          {att.loading ? <Loading /> : !att.data?.records.length ? <Empty /> : (
            <div className="max-h-96 overflow-auto"><table className="w-full text-sm"><thead><tr><Th>{t("studentId")}</Th><Th>{t("name")}</Th><Th>{t("department")}</Th><Th>{t("time")}</Th><Th>{t("method")}</Th></tr></thead>
              <tbody>{att.data.records.map((r) => (<tr key={r.student_id} className="border-t border-slate-100"><Td><span className="ltr">{r.institutional_id}</span></Td><Td>{r.name}</Td><Td>{(lang === "ar" ? r.department_ar : r.department_en) ?? "—"}</Td><Td>{fmt(r.marked_at)}</Td><Td><Badge tone={r.method === "qr" ? "green" : "amber"}>{t(r.method)}</Badge></Td></tr>))}</tbody></table></div>)}
        </Card>
      </div>
      {status === "open" && <ManualMark lectureId={id} courseId={l.course_id} markedIds={new Set(att.data?.records.map((r) => r.student_id))} onDone={() => void att.reload()} errText={err} />}
    </>
  );
}

function QrPanel({ lectureId, onClosed }: { lectureId: string; onClosed: () => void }) {
  const { t, num, err } = useI18n();
  const [state, setState] = useState<QrState>({ kind: "loading" });
  const [now, setNow] = useState(() => Date.now());
  const closedRef = useRef(onClosed); closedRef.current = onClosed;

  const controller = useMemo(() => new QrController({
    fetchQr: () => api.get<QrResponse>(`/teacher/lectures/${lectureId}/qr`),
    now: () => Date.now(),
    setTimer: (fn, ms) => window.setTimeout(fn, ms),
    clearTimer: (h) => window.clearTimeout(h as number),
    onState: (s) => { setState(s); if (s.kind === "closed") closedRef.current(); },
  }), [lectureId]);

  useEffect(() => { controller.start(); return () => controller.stop(); }, [controller]);   // timers cleared on unmount
  useEffect(() => { const h = window.setInterval(() => setNow(Date.now()), 200); return () => window.clearInterval(h); }, []);

  const remaining = remainingMs(state, now);
  const showQr = state.kind === "ready" && remaining > 0;       // an expired token is NEVER drawn as usable
  const secs = Math.ceil(remaining / 1000);
  return (
    <Card className="text-center">
      <div className="mb-2 flex items-center justify-between"><Badge tone="green">{t("lectureOpen")}</Badge><Btn variant="ghost" onClick={() => controller.reload()}>{t("retry")}</Btn></div>
      <div className="mx-auto flex aspect-square w-full max-w-[380px] items-center justify-center rounded-xl bg-white p-3" aria-live="polite">
        {showQr && state.kind === "ready" ? <QRCodeSVG value={state.token} size={512} level="M" marginSize={2} style={{ width: "100%", height: "auto" }} />
          : state.kind === "error" ? <p className="text-sm text-rose-700">{err(state.code)}<br />{t("connectionProblem")}</p>
          : state.kind === "closed" ? <p className="text-sm text-slate-600">{t("lectureClosed")}</p>
          : <p className="text-sm text-slate-500">{t("refreshing")}</p>}
      </div>
      <p className="mt-2 text-sm text-slate-600">{t("scanTheCode")}</p>
      <div className="mt-2" role="timer" aria-label={t("validFor")}>
        <div className="mx-auto h-2 w-full max-w-[380px] overflow-hidden rounded-full bg-slate-200"><div className="h-full bg-indigo-600 transition-[width] duration-200" style={{ width: `${showQr ? (remaining / 15000) * 100 : 0}%` }} /></div>
        <div className="mt-1 text-lg font-semibold tabular-nums">{showQr ? `${num(secs)} ${t("seconds")}` : "—"}</div>
      </div>
    </Card>
  );
}

function ManualMark({ lectureId, courseId, markedIds, onDone, errText }: { lectureId: string; courseId: string; markedIds: Set<string>; onDone: () => void; errText: (c?: string) => string }) {
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const students = useApi<Student[]>(`/teacher/courses/${courseId}/students?page=1&page_size=100&search=${encodeURIComponent(search)}`);
  const [msg, setMsg] = useState("");
  const mark = useCallback(async (sid: string) => {
    setMsg("");
    try { await api.post(`/teacher/lectures/${lectureId}/attendance/manual`, { student_id: sid }); onDone(); } catch (e) { setMsg(errText((e as ApiError).code)); }
  }, [lectureId, onDone, errText]);
  return (
    <Card>
      <h2 className="font-semibold">{t("markManually")}</h2>
      <p className="mb-2 text-sm text-slate-600">{t("markManuallyHint")}</p>
      <Input placeholder={t("search")} value={search} onChange={(e) => setSearch(e.target.value)} className="mb-2 max-w-xs" />
      {msg && <p role="alert" className="mb-2 text-sm text-rose-700">{msg}</p>}
      <div className="max-h-60 overflow-auto">
        {students.data?.filter((s) => !markedIds.has(s.id)).map((s) => (
          <div key={s.id} className="flex items-center justify-between border-t border-slate-100 py-1.5 text-sm"><span><span className="ltr">{s.institutional_id}</span> — {s.name}</span><Btn variant="ghost" onClick={() => void mark(s.id)}>{t("markPresent")}</Btn></div>))}
      </div>
    </Card>
  );
}
