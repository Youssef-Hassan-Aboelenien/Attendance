import { NavLink, Navigate, Outlet, Route, Routes } from "react-router-dom";
import { useAuth } from "./lib/auth";
import { useI18n } from "./i18n/I18nProvider";
import { Loading } from "./components/ui";
import { Login } from "./pages/Login";
import { Dashboard } from "./pages/Dashboard";
import { Courses } from "./pages/Courses";
import { CourseDetail } from "./pages/CourseDetail";
import { LectureLive } from "./pages/LectureLive";
import { DeviceRequests } from "./pages/DeviceRequests";
import { SecurityEvents } from "./pages/SecurityEvents";

export function LangToggle() {
  const { t, toggle } = useI18n();
  return <button onClick={toggle} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-100" aria-label="Switch language / تغيير اللغة">{t("language")}</button>;
}

function Shell() {
  const { user, ready, logout } = useAuth();
  const { t } = useI18n();
  if (!ready) return <Loading />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.role === "student") return <Navigate to="/login" replace />;
  const link = ({ isActive }: { isActive: boolean }) => `rounded-lg px-3 py-1.5 text-sm ${isActive ? "bg-indigo-100 text-indigo-800" : "text-slate-600 hover:bg-slate-100"}`;
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-4 py-2">
          <strong className="me-3 text-indigo-700">{t("appName")}</strong>
          <nav className="flex flex-1 flex-wrap gap-1">
            <NavLink to="/" end className={link}>{t("dashboard")}</NavLink>
            <NavLink to="/courses" className={link}>{t("courses")}</NavLink>
            <NavLink to="/device-requests" className={link}>{t("deviceRequests")}</NavLink>
            <NavLink to="/security-events" className={link}>{t("securityEvents")}</NavLink>
          </nav>
          <span className="text-sm text-slate-600">{user.name}</span>
          <LangToggle />
          <button onClick={() => void logout()} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-100">{t("signOut")}</button>
        </div>
      </header>
      <main className="mx-auto max-w-6xl space-y-4 p-4"><Outlet /></main>
    </div>
  );
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route element={<Shell />}>
        <Route index element={<Dashboard />} />
        <Route path="courses" element={<Courses />} />
        <Route path="courses/:id" element={<CourseDetail />} />
        <Route path="lectures/:id" element={<LectureLive />} />
        <Route path="device-requests" element={<DeviceRequests />} />
        <Route path="security-events" element={<SecurityEvents />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
