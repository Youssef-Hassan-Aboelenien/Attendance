import { NavLink, Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { useAuth } from "./lib/auth";
import { useI18n } from "./i18n/I18nProvider";
import { Loading } from "./components/ui";
import { Login } from "./pages/Login";
import { Dashboard } from "./pages/Dashboard";
import { Courses } from "./pages/Courses";
import { CourseDetail } from "./pages/CourseDetail";
import { LectureLive } from "./pages/LectureLive";
import { DeviceRequests } from "./pages/DeviceRequests";
import { LinkedDevices } from "./pages/LinkedDevices";
import { SecurityEvents } from "./pages/SecurityEvents";

export function LangToggle() {
  const { t, toggle } = useI18n();
  return <button onClick={toggle} className="animated-button rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-100" aria-label="Switch language / تغيير اللغة">{t("language")}</button>;
}

function Shell() {
  const { user, ready, logout } = useAuth();
  const { t } = useI18n();
  const location = useLocation();
  if (!ready) return <Loading />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.role === "student") return <Navigate to="/login" replace />;
  const link = ({ isActive }: { isActive: boolean }) => `app-nav-link rounded-xl px-3 py-2 text-sm font-medium transition duration-150 ${isActive ? "bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-md" : "text-slate-600 hover:bg-indigo-50 hover:text-indigo-700"}`;
  return (
    <div className="min-h-screen">
      <header className="app-header sticky top-0 z-10 border-b border-white/70 bg-white shadow-sm">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-4 py-2">
          <div className="me-3 flex items-center gap-2 text-indigo-700">
            <img src="/logo.png" alt="" className="brand-logo h-14 w-14 object-contain drop-shadow-sm" />
            <strong className="text-lg tracking-tight">{t("appName")}</strong>
          </div>
          <nav className="flex flex-1 flex-wrap gap-1">
            <NavLink to="/" end className={link}>{t("dashboard")}</NavLink>
            <NavLink to="/courses" className={link}>{t("courses")}</NavLink>
            <NavLink to="/device-requests" className={link}>{t("deviceRequests")}</NavLink>
            <NavLink to="/linked-devices" className={link}>{t("linkedDevices")}</NavLink>
            <NavLink to="/security-events" className={link}>{t("securityEvents")}</NavLink>
          </nav>
          <span className="text-sm text-slate-600">{user.name}</span>
          <LangToggle />
          <button onClick={() => void logout()} className="animated-button rounded-lg border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-100">{t("signOut")}</button>
        </div>
      </header>
      <main key={location.pathname} className="page-content mx-auto max-w-6xl space-y-5 px-4 py-6"><Outlet /></main>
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
        <Route path="linked-devices" element={<LinkedDevices />} />
        <Route path="security-events" element={<SecurityEvents />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
