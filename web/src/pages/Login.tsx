import { useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { useI18n } from "../i18n/I18nProvider";
import { Btn, Card, ErrorBox, Field, Input } from "../components/ui";
import { LangToggle } from "../App";
import type { ApiError } from "../lib/api";

/** Sign in, or (for a new teacher) create an account with a username + password. No admin is involved. */
export function Login() {
  const { user, login, signUp } = useAuth();
  const { t } = useI18n();
  const nav = useNavigate();
  const [mode, setMode] = useState<"in" | "up">("in");
  const [username, setUsername] = useState(""); const [pw, setPw] = useState("");
  const [name, setName] = useState(""); const [join, setJoin] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState<ApiError | null>(null);
  if (user && user.role !== "student") return <Navigate to="/" replace />;
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      if (mode === "in") await login(username.trim(), pw);
      else await signUp({ username: username.trim(), name: name.trim(), password: pw, join_code: join.trim() });
      nav("/");
    } catch (x) { setError(x as ApiError); } finally { setBusy(false); }
  };
  return (
    <div className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-5 p-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-indigo-700">
          <img src="/logo.png" alt="" className="h-16 w-16 object-contain drop-shadow-sm" />
          <h1 className="text-2xl font-bold tracking-tight">{t("appName")}</h1>
        </div>
        <LangToggle />
      </div>
      <Card>
        <form onSubmit={submit} className="space-y-3">
          <Field label={t("username")}><Input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required dir="ltr" placeholder="DR_john" /></Field>
          {mode === "up" && <p className="text-xs text-slate-500">{t("usernameHint")}</p>}
          {mode === "up" && <Field label={t("fullName")}><Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required /></Field>}
          <Field label={t("password")}><Input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete={mode === "in" ? "current-password" : "new-password"} minLength={mode === "up" ? 8 : undefined} required dir="ltr" /></Field>
          {mode === "up" && <p className="text-xs text-slate-500">{t("passwordHint")}</p>}
          {mode === "up" && <Field label={t("joinCode")}><Input value={join} onChange={(e) => setJoin(e.target.value)} required dir="ltr" autoComplete="off" /></Field>}
          {mode === "up" && <p className="text-xs text-slate-500">{t("joinCodeHint")}</p>}
          <ErrorBox error={error} />
          <Btn type="submit" disabled={busy} className="w-full">{busy ? t("loading") : mode === "in" ? t("signIn") : t("createAccount")}</Btn>
        </form>
      </Card>
      <button type="button" className="text-sm text-indigo-700 underline" onClick={() => { setMode(mode === "in" ? "up" : "in"); setError(null); }}>{mode === "in" ? t("noAccount") : t("haveAccount")}</button>
    </div>
  );
}
