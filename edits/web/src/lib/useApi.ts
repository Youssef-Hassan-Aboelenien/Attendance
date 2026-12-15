import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api } from "./api";

export function useApi<T>(path: string | null, pollMs?: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(path !== null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    if (path === null) return;
    try { const d = await api.get<T>(path); if (alive.current) { setData(d); setError(null); } }
    catch (e) { if (alive.current) setError(e as ApiError); }
    finally { if (alive.current) setLoading(false); }
  }, [path]);

  useEffect(() => {
    alive.current = true;
    setLoading(path !== null);
    void load();
    if (!pollMs) return () => { alive.current = false; };
    const id = setInterval(() => { if (document.visibilityState === "visible") void load(); }, pollMs);
    return () => { alive.current = false; clearInterval(id); };
  }, [load, pollMs, path]);

  return { data, error, loading, reload: load };
}
