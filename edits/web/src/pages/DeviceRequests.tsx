import { useState } from "react";
import { useApi } from "../lib/useApi";
import { api, type ApiError } from "../lib/api";
import { useI18n } from "../i18n/I18nProvider";
import { Badge, Btn, Card, Empty, ErrorBox, Loading, Td, Th } from "../components/ui";

interface Req { id: string; status: "pending" | "approved" | "rejected" | "completed" | "cancelled"; reason: string; created_at: number; student_name: string; institutional_id: string }

export function DeviceRequests() {
  const { t, fmt } = useI18n();
  const { data, error, loading, reload } = useApi<Req[]>("/teacher/device-requests", 15000);
  const [err, setErr] = useState<ApiError | null>(null);
  const review = async (id: string, decision: "approve" | "reject") => { setErr(null); try { await api.post(`/teacher/device-requests/${id}/review`, { decision }); await reload(); } catch (e) { setErr(e as ApiError); } };
  const tone = (s: Req["status"]) => (s === "pending" ? "amber" : s === "rejected" ? "red" : s === "cancelled" ? "slate" : "green");
  return (
    <>
      <h1 className="text-xl font-bold">{t("deviceRequests")}</h1>
      <ErrorBox error={err ?? error} onRetry={reload} />
      <Card>
        {loading ? <Loading /> : !data?.length ? <Empty /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><Th>{t("studentId")}</Th><Th>{t("name")}</Th><Th>{t("reason")}</Th><Th>{t("requestedAt")}</Th><Th>{t("status")}</Th><Th /></tr></thead>
            <tbody>{data.map((r) => (<tr key={r.id} className="border-t border-slate-100"><Td><span className="ltr">{r.institutional_id}</span></Td><Td>{r.student_name}</Td><Td>{r.reason}</Td><Td>{fmt(r.created_at)}</Td><Td><Badge tone={tone(r.status)}>{t(r.status === "cancelled" ? "rejected" : r.status)}</Badge></Td>
              <Td>{r.status === "pending" && <span className="flex gap-2"><Btn onClick={() => void review(r.id, "approve")}>{t("approve")}</Btn><Btn variant="ghost" onClick={() => void review(r.id, "reject")}>{t("reject")}</Btn></span>}</Td></tr>))}</tbody></table></div>)}
      </Card>
    </>
  );
}
