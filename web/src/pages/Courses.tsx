import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useApi } from "../lib/useApi";
import { api, type ApiError } from "../lib/api";
import { useI18n } from "../i18n/I18nProvider";
import { Btn, Card, Empty, ErrorBox, Field, Input, Loading } from "../components/ui";

interface Course { id: string; code: string; name: string; description: string; student_count: number }

export function Courses() {
  const { t, num } = useI18n();
  const [search, setSearch] = useState(""); const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useApi<Course[]>(`/teacher/courses?page=${page}&page_size=10&search=${encodeURIComponent(search)}`);
  const [form, setForm] = useState({ code: "", name: "", description: "" });
  const [err, setErr] = useState<ApiError | null>(null);
  const create = async (e: FormEvent) => {
    e.preventDefault(); setErr(null);
    try { await api.post("/teacher/courses", form); setForm({ code: "", name: "", description: "" }); await reload(); } catch (x) { setErr(x as ApiError); }
  };
  return (
    <>
      <h1 className="text-xl font-bold">{t("courses")}</h1>
      <Card>
        <h2 className="mb-2 font-semibold">{t("newCourse")}</h2>
        <form onSubmit={create} className="grid gap-3 md:grid-cols-4">
          <Field label={t("courseCode")}><Input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} required maxLength={40} dir="ltr" /></Field>
          <Field label={t("courseName")}><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required maxLength={200} /></Field>
          <Field label={t("description")}><Input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} maxLength={2000} /></Field>
          <div className="flex items-end"><Btn type="submit" className="w-full">{t("create")}</Btn></div>
        </form>
        <div className="mt-2"><ErrorBox error={err} /></div>
      </Card>
      <Card>
        <Input placeholder={t("search")} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} className="mb-3 max-w-xs" />
        {loading ? <Loading /> : error ? <ErrorBox error={error} onRetry={reload} /> : !data || data.length === 0 ? <Empty /> : data.map((c) => (
          <Link key={c.id} to={`/courses/${c.id}`} className="flex justify-between rounded-lg px-2 py-2 hover:bg-slate-50">
            <span><span className="ltr font-medium">{c.code}</span> — {c.name}</span><span className="text-sm text-slate-500">{num(c.student_count)} {t("students")}</span>
          </Link>))}
        <div className="mt-3 flex items-center gap-2">
          <Btn variant="ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>{t("previous")}</Btn>
          <span className="text-sm text-slate-500">{t("page")} {num(page)}</span>
          <Btn variant="ghost" disabled={!data || data.length < 10} onClick={() => setPage(page + 1)}>{t("next")}</Btn>
        </div>
      </Card>
    </>
  );
}
