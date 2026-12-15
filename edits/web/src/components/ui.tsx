import type { ButtonHTMLAttributes, ReactNode } from "react";
import { useI18n } from "../i18n/I18nProvider";
import type { ApiError } from "../lib/api";

export const Card = ({ children, className = "" }: { children: ReactNode; className?: string }) =>
  <section className={`rounded-xl border border-slate-200 bg-white p-4 shadow-sm ${className}`}>{children}</section>;

export function Btn({ variant = "primary", className = "", ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "danger" }) {
  const v = { primary: "bg-indigo-600 text-white hover:bg-indigo-700", ghost: "border border-slate-300 bg-white hover:bg-slate-100", danger: "bg-rose-600 text-white hover:bg-rose-700" }[variant];
  return <button {...p} className={`rounded-lg px-3 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50 ${v} ${className}`} />;
}

export const Input = (p: React.InputHTMLAttributes<HTMLInputElement>) =>
  <input {...p} className={`w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none ${p.className ?? ""}`} />;

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block text-sm"><span className="mb-1 block font-medium text-slate-700">{label}</span>{children}</label>;
}

export function ErrorBox({ error, onRetry }: { error: ApiError | null; onRetry?: () => void }) {
  const { err, t } = useI18n();
  if (!error) return null;
  return (
    <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
      <span>{err(error.code)}</span>
      {onRetry && <button className="underline" onClick={onRetry}>{t("retry")}</button>}
    </div>
  );
}

export const Loading = () => { const { t } = useI18n(); return <p className="p-4 text-sm text-slate-500">{t("loading")}</p>; };
export const Empty = () => { const { t } = useI18n(); return <p className="p-4 text-sm text-slate-500">{t("noData")}</p>; };

export function Th({ children }: { children?: ReactNode }) { return <th className="px-3 py-2 text-start font-semibold text-slate-600">{children}</th>; }
export const Td = ({ children, className = "" }: { children?: ReactNode; className?: string }) => <td className={`px-3 py-2 ${className}`}>{children}</td>;

export function Badge({ tone, children }: { tone: "green" | "amber" | "slate" | "red"; children: ReactNode }) {
  const c = { green: "bg-emerald-100 text-emerald-800", amber: "bg-amber-100 text-amber-800", slate: "bg-slate-100 text-slate-700", red: "bg-rose-100 text-rose-800" }[tone];
  return <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${c}`}>{children}</span>;
}
