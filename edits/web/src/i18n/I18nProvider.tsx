import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { dictionaries, type Key, type Lang } from "./dict";

interface I18n {
  lang: Lang;
  dir: "ltr" | "rtl";
  t: (key: Key) => string;
  toggle: () => void;
  /** Maps a backend error code to a localized message. */
  err: (code: string | undefined) => string;
  /** Locale-aware date/time. Latin or Arabic-Indic digits follow the locale. */
  fmt: (ms: number) => string;
  num: (n: number) => string;
}

const Ctx = createContext<I18n | null>(null);
const STORAGE_KEY = "att_lang";

function initialLang(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "ar" || saved === "en") return saved;
  } catch { /* storage unavailable: fall through */ }
  return typeof navigator !== "undefined" && navigator.language?.toLowerCase().startsWith("ar") ? "ar" : "en";
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Lang>(initialLang);
  const dir = lang === "ar" ? "rtl" : "ltr";
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = dir;
    try { localStorage.setItem(STORAGE_KEY, lang); } catch { /* ignore */ }
  }, [lang, dir]);

  const value = useMemo<I18n>(() => {
    const dict = dictionaries[lang];
    const locale = lang === "ar" ? "ar-EG" : "en-GB";
    return {
      lang, dir,
      t: (k) => dict[k],
      toggle: () => setLang((l) => (l === "en" ? "ar" : "en")),
      err: (code) => (dict[`err.${code ?? "UNKNOWN"}` as Key] ?? dict["err.UNKNOWN"]),
      fmt: (ms) => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(ms)),
      num: (n) => new Intl.NumberFormat(locale).format(n),
    };
  }, [lang, dir]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18n {
  const v = useContext(Ctx);
  if (!v) throw new Error("useI18n outside provider");
  return v;
}
