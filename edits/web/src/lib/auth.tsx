import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api } from "./api";

export interface User { id: string; institutional_id: string; name: string; email: string | null; role: "teacher" | "admin" | "student" }
interface AuthCtx { user: User | null; ready: boolean; login: (username: string, password: string) => Promise<void>; signUp: (b: { username: string; name: string; password: string; join_code: string }) => Promise<void>; logout: () => Promise<void> }
const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);

  const load = useCallback(async () => {
    try { setUser((await api.get<{ user: User }>("/auth/me")).user); } catch { setUser(null); }
    setReady(true);
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const h = () => setUser(null);                      // any 401 from the API signs the UI out
    window.addEventListener("att:unauthenticated", h);
    return () => window.removeEventListener("att:unauthenticated", h);
  }, []);

  const value: AuthCtx = {
    user, ready,
    login: async (username, password) => { await api.post("/auth/login", { username, password, client: "web" }); await load(); },
    signUp: async (b) => { await api.post("/auth/teacher-signup", b); await load(); },
    logout: async () => { try { await api.post("/auth/logout"); } finally { setUser(null); } },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export function useAuth(): AuthCtx { const v = useContext(Ctx); if (!v) throw new Error("no auth"); return v; }
