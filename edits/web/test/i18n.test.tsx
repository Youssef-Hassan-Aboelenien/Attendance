import { describe, expect, it, beforeEach } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { I18nProvider, useI18n } from "../src/i18n/I18nProvider";
import { ar, en } from "../src/i18n/dict";

function Probe() {
  const { t, toggle, err, lang, fmt } = useI18n();
  return <div><span data-testid="t">{t("signIn")}</span><span data-testid="e">{err("NOT_ENROLLED")}</span><span data-testid="u">{err("SOMETHING_NEW")}</span><span data-testid="l">{lang}</span><span data-testid="f">{fmt(Date.UTC(2026, 9, 23, 10))}</span><button onClick={toggle}>toggle</button></div>;
}

beforeEach(() => { cleanup(); localStorage.clear(); document.documentElement.removeAttribute("dir"); });

describe("language switching", () => {
  it("has an Arabic string for every English key and none are empty", () => {
    expect(Object.keys(ar).sort()).toEqual(Object.keys(en).sort());
    for (const [k, v] of Object.entries(ar)) expect(v.trim().length, k).toBeGreaterThan(0);
  });
  it("toggles to Arabic, flips document direction to RTL, and persists the choice", async () => {
    render(<I18nProvider><Probe /></I18nProvider>);
    expect(screen.getByTestId("t").textContent).toBe("Sign in");
    expect(document.documentElement.dir).toBe("ltr");
    await act(async () => { screen.getByText("toggle").click(); });
    expect(screen.getByTestId("t").textContent).toBe("تسجيل الدخول");
    expect(document.documentElement.dir).toBe("rtl"); expect(document.documentElement.lang).toBe("ar");
    expect(localStorage.getItem("att_lang")).toBe("ar");
    expect(screen.getByTestId("e").textContent).toBe("هذا الطالب غير مسجّل في المقرر.");
  });
  it("falls back to a localized generic message for unknown backend error codes", async () => {
    render(<I18nProvider><Probe /></I18nProvider>);
    expect(screen.getByTestId("u").textContent).toBe("Unexpected error.");
    await act(async () => { screen.getByText("toggle").click(); });
    expect(screen.getByTestId("u").textContent).toBe("خطأ غير متوقع.");
  });
  it("restores the saved language on load", () => {
    localStorage.setItem("att_lang", "ar");
    render(<I18nProvider><Probe /></I18nProvider>);
    expect(screen.getByTestId("l").textContent).toBe("ar"); expect(document.documentElement.dir).toBe("rtl");
  });
});
