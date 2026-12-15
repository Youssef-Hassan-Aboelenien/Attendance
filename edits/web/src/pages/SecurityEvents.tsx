import { useApi } from "../lib/useApi";
import { useI18n } from "../i18n/I18nProvider";
import { Badge, Card, Empty, ErrorBox, Loading, Td, Th } from "../components/ui";

interface Ev { id: string; event_type: string; severity: "info" | "warning" | "critical"; created_at: number; subject_name: string | null; details: string }

export function SecurityEvents() {
  const { t, fmt } = useI18n();
  const { data, error, loading, reload } = useApi<Ev[]>("/teacher/security-events", 20000);
  return (
    <>
      <h1 className="text-xl font-bold">{t("securityEvents")}</h1>
      <ErrorBox error={error} onRetry={reload} />
      <Card>
        {loading ? <Loading /> : !data?.length ? <Empty /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><Th>{t("when")}</Th><Th>{t("event")}</Th><Th>{t("name")}</Th><Th>{t("severity")}</Th></tr></thead>
            <tbody>{data.map((e) => (<tr key={e.id} className="border-t border-slate-100"><Td>{fmt(e.created_at)}</Td><Td><span className="ltr">{e.event_type}</span> <span className="ltr text-xs text-slate-500">{e.details !== "{}" ? e.details : ""}</span></Td><Td>{e.subject_name ?? "—"}</Td><Td><Badge tone={e.severity === "critical" ? "red" : "amber"}>{e.severity}</Badge></Td></tr>))}</tbody></table></div>)}
      </Card>
    </>
  );
}
