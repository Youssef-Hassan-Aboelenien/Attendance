import { useState } from "react";
import { useApi } from "../lib/useApi";
import { api, type ApiError } from "../lib/api";
import { useI18n } from "../i18n/I18nProvider";
import { Badge, Btn, Card, Empty, ErrorBox, Input, Loading, Td, Th } from "../components/ui";

interface LinkedDevice {
  fingerprint: string;
  student_id: string;
  institutional_id: string;
  student_name: string;
  registered_at: number;
  updated_at: number;
  platform: "android" | "ios" | null;
  phone_status: "active" | "revoked" | null;
  key_fingerprint: string | null;
}

export function LinkedDevices() {
  const { t, fmt, num } = useI18n();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useApi<LinkedDevice[]>(
    `/teacher/linked-devices?page=${page}&page_size=20&search=${encodeURIComponent(search)}`,
  );
  const [err, setErr] = useState<ApiError | null>(null);
  const [busyFingerprint, setBusyFingerprint] = useState<string | null>(null);
  const [message, setMessage] = useState("");

  const unlink = async (device: LinkedDevice) => {
    if (!window.confirm(`${t("confirmManualUnlink")} ${device.student_name} (${device.institutional_id})?`)) return;
    setErr(null);
    setMessage("");
    setBusyFingerprint(device.fingerprint);
    try {
      await api.del(`/teacher/linked-devices/${device.fingerprint}`);
      setMessage(t("phoneUnlinked"));
      await reload();
    } catch (e) {
      setErr(e as ApiError);
    } finally {
      setBusyFingerprint(null);
    }
  };

  return (
    <>
      <h1 className="text-xl font-bold">{t("linkedDevices")}</h1>
      <p className="text-sm text-slate-600">{t("linkedDevicesHint")}</p>
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600">
        <p><strong>{t("activeDevice")}:</strong> {t("activeDeviceHelp")}</p>
        <p><strong>{t("revokedDevice")}:</strong> {t("revokedDeviceHelp")}</p>
        <p><strong>{t("unmatchedPhone")}:</strong> {t("unmatchedPhoneHelp")}</p>
      </div>
      <ErrorBox error={err ?? error} onRetry={reload} />
      {message && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
      <Card>
        <Input
          placeholder={t("search")}
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          className="mb-3 max-w-xs"
        />
        {loading ? <Loading /> : !data?.length ? <Empty /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr><Th>{t("studentId")}</Th><Th>{t("name")}</Th><Th>{t("linkedPhones")}</Th><Th>{t("status")}</Th><Th>{t("linkedAt")}</Th><Th>{t("lastSeen")}</Th><Th /></tr></thead>
              <tbody>{data.map((device) => (
                <tr key={device.fingerprint} className="border-t border-slate-100">
                  <Td><span className="ltr">{device.institutional_id}</span></Td>
                  <Td>{device.student_name}</Td>
                  <Td>
                    <div className="space-y-1">
                      <div>{device.platform ? t(device.platform) : t("unmatchedPhone")}</div>
                      <div className="text-xs text-slate-500">{t("installationFingerprint")}: <code dir="ltr">{device.fingerprint}</code></div>
                      {device.key_fingerprint && <div className="text-xs text-slate-500">{t("keyFingerprint")}: <code dir="ltr">{device.key_fingerprint}</code></div>}
                    </div>
                  </Td>
                  <Td>
                    {device.phone_status
                      ? <Badge tone={device.phone_status === "active" ? "green" : "slate"}>{t(device.phone_status === "active" ? "activeDevice" : "revokedDevice")}</Badge>
                      : <Badge tone="amber">{t("unmatchedPhone")}</Badge>}
                  </Td>
                  <Td>{fmt(device.registered_at)}</Td>
                  <Td>{fmt(device.updated_at)}</Td>
                  <Td><Btn variant="danger" disabled={busyFingerprint === device.fingerprint} onClick={() => void unlink(device)}>{t("unlinkPhone")}</Btn></Td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
        <div className="mt-3 flex items-center gap-2">
          <Btn variant="ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>{t("previous")}</Btn>
          <span className="text-sm text-slate-500">{t("page")} {num(page)}</span>
          <Btn variant="ghost" disabled={!data || data.length < 20} onClick={() => setPage(page + 1)}>{t("next")}</Btn>
        </div>
      </Card>
    </>
  );
}
