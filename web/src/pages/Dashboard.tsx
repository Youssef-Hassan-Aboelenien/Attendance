import { Link } from "react-router-dom";
import { useApi } from "../lib/useApi";
import { useI18n } from "../i18n/I18nProvider";
import { Badge, Card, Empty, ErrorBox, Loading } from "../components/ui";

interface Dash {
  courses: { id: string; code: string; name: string; student_count: number }[];
  active_lectures: { id: string; title: string; course_code: string; present_count: number; enrolled_count: number }[];
  recent_lectures: { id: string; title: string; status: string; scheduled_start: number; course_code: string; present_count: number; enrolled_count: number }[];
  pending_device_requests: number;
}

export function Dashboard() {
  const { data, error, loading, reload } = useApi<Dash>("/teacher/dashboard", 15000);
  const { t, fmt, num } = useI18n();
  if (loading) return <Loading />;
  if (error && !data) return <ErrorBox error={error} onRetry={reload} />;
  if (!data) return null;
  return (
    <>
      <h1 className="text-xl font-bold">{t("dashboard")}</h1>
      <div className="grid gap-4 md:grid-cols-3">
        <Card><div className="text-sm text-slate-500">{t("assignedCourses")}</div><div className="text-3xl font-bold">{num(data.courses.length)}</div></Card>
        <Card><div className="text-sm text-slate-500">{t("activeLectures")}</div><div className="text-3xl font-bold">{num(data.active_lectures.length)}</div></Card>
        <Card><Link to="/device-requests"><div className="text-sm text-slate-500">{t("pendingRequests")}</div><div className="text-3xl font-bold">{num(data.pending_device_requests)}</div></Link></Card>
      </div>
      <Card>
        <h2 className="mb-2 font-semibold">{t("activeLectures")}</h2>
        {data.active_lectures.length === 0 ? <Empty /> : data.active_lectures.map((l) => (
          <Link key={l.id} to={`/lectures/${l.id}`} className="flex items-center justify-between rounded-lg px-2 py-2 hover:bg-slate-50">
            <span><span className="ltr font-medium">{l.course_code}</span> — {l.title}</span>
            <Badge tone="green">{num(l.present_count)} / {num(l.enrolled_count)} {t("present")}</Badge>
          </Link>))}
      </Card>
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <h2 className="mb-2 font-semibold">{t("assignedCourses")}</h2>
          {data.courses.length === 0 ? <Empty /> : data.courses.map((c) => (
            <Link key={c.id} to={`/courses/${c.id}`} className="flex justify-between rounded-lg px-2 py-2 hover:bg-slate-50">
              <span><span className="ltr font-medium">{c.code}</span> — {c.name}</span><span className="text-sm text-slate-500">{num(c.student_count)} {t("students")}</span>
            </Link>))}
        </Card>
        <Card>
          <h2 className="mb-2 font-semibold">{t("recentLectures")}</h2>
          {data.recent_lectures.length === 0 ? <Empty /> : data.recent_lectures.map((l) => (
            <Link key={l.id} to={`/lectures/${l.id}`} className="flex justify-between gap-2 rounded-lg px-2 py-2 hover:bg-slate-50">
              <span><span className="ltr font-medium">{l.course_code}</span> — {l.title}<br /><span className="text-xs text-slate-500">{fmt(l.scheduled_start)}</span></span>
              <span className="text-sm text-slate-500">{num(l.present_count)}/{num(l.enrolled_count)}</span>
            </Link>))}
        </Card>
      </div>
    </>
  );
}
