import { useState } from "react";
import { useApi } from "../lib/useApi";
import { api, type ApiError } from "../lib/api";
import { useI18n } from "../i18n/I18nProvider";
import { Badge, Btn, Card, Empty, ErrorBox, Loading, Td, Th } from "../components/ui";

interface LinkedPhone {
  fingerprint: string;
  platform: "android" | "ios" | null;
  phone_status: "active" | "revoked" | null;
  key_fingerprint: string | null;
  registered_at: number;
  updated_at: number;
}

interface Req {
  id: string;
  status: "pending" | "approved" | "rejected" | "completed" | "cancelled";
  reason: string;
  created_at: number;
  student_name: string;
  institutional_id: string;
  linked_phones: LinkedPhone[];
}

export function DeviceRequests() {
  const { t, fmt } = useI18n();
  const { data, error, loading, reload } = useApi<Req[]>("/teacher/device-requests", 15000);
  const [err, setErr] = useState<ApiError | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const review = async (id: string, decision: "approve" | "reject", fingerprint?: string) => {
    setErr(null);
    setBusyId(id);
    try {
      await api.post(`/teacher/device-requests/${id}/review`, {
        decision,
        ...(fingerprint ? { release_installation_fingerprint: fingerprint } : {}),
      });
      await reload();
    } catch (e) {
      setErr(e as ApiError);
    } finally {
      setBusyId(null);
    }
  };
  const releasePhone = (id: string, fingerprint: string) => {
    if (window.confirm(t("confirmApproveAndUnlinkPhone"))) void review(id, "approve", fingerprint);
  };
  const tone = (s: Req["status"]) => (s === "pending" ? "amber" : s === "rejected" ? "red" : s === "cancelled" ? "slate" : "green");
  return (
    <>
      <h1 className="text-xl font-bold">{t("deviceRequests")}</h1>
      <ErrorBox error={err ?? error} onRetry={reload} />
      <Card>
        {loading ? <Loading /> : !data?.length ? <Empty /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><Th>{t("studentId")}</Th><Th>{t("name")}</Th><Th>{t("reason")}</Th><Th>{t("linkedPhones")}</Th><Th>{t("requestedAt")}</Th><Th>{t("status")}</Th><Th /></tr></thead>
            <tbody>{data.map((r) => (<tr key={r.id} className="border-t border-slate-100"><Td><span className="ltr">{r.institutional_id}</span></Td><Td>{r.student_name}</Td><Td>{r.reason}</Td>
              <Td>
                {r.linked_phones.length ? (
                  <div className="min-w-56 space-y-2">
                    {r.linked_phones.map((phone) => (
                      <div key={phone.fingerprint} className="rounded-lg border border-slate-200 p-2">
                        <div className="font-medium">
                          {phone.platform ? t(phone.platform) : t("unmatchedPhone")}
                          {phone.phone_status ? ` · ${t(phone.phone_status === "active" ? "activeDevice" : "revokedDevice")}` : ""}
                        </div>
                        <div className="text-xs text-slate-500">{t("installationFingerprint")}: <code dir="ltr">{phone.fingerprint}</code></div>
                        {phone.key_fingerprint && <div className="text-xs text-slate-500">{t("keyFingerprint")}: <code dir="ltr">{phone.key_fingerprint}</code></div>}
                        <div className="text-xs text-slate-500">{t("linkedAt")}: {fmt(phone.registered_at)} · {t("lastSeen")}: {fmt(phone.updated_at)}</div>
                        {r.status === "pending" && (
                          <Btn
                            className="mt-2"
                            disabled={busyId === r.id}
                            onClick={() => releasePhone(r.id, phone.fingerprint)}
                          >
                            {t("approveAndUnlinkPhone")}
                          </Btn>
                        )}
                      </div>
                    ))}
                  </div>
                ) : <span className="text-slate-500">{t("noLinkedPhones")}</span>}
              </Td>
              <Td>{fmt(r.created_at)}</Td><Td><Badge tone={tone(r.status)}>{t(r.status === "cancelled" ? "rejected" : r.status)}</Badge></Td>
              <Td>{r.status === "pending" && <span className="flex gap-2"><Btn disabled={busyId === r.id} onClick={() => void review(r.id, "approve")}>{t("approve")}</Btn><Btn disabled={busyId === r.id} variant="ghost" onClick={() => void review(r.id, "reject")}>{t("reject")}</Btn></span>}</Td></tr>))}</tbody></table></div>)}
      </Card>
    </>
  );
}
