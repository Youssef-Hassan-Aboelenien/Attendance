export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

export interface QrResponse { token: string; issued_at: number; expires_at: number; server_now: number }

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers: { "Content-Type": "application/json", "X-Requested-With": "attendance-web" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "NETWORK", "network");
  }
  if (!res.ok) {
    let code = "UNKNOWN", message = res.statusText;
    try { const j = await res.json(); code = j.error?.code ?? code; message = j.error?.message ?? message; } catch { /* non-JSON */ }
    if (res.status === 401 && code !== "INVALID_CREDENTIALS") window.dispatchEvent(new CustomEvent("att:unauthenticated"));
    throw new ApiError(res.status, code, message);
  }
  const json = await res.json();
  return json.data as T;
}

export const api = {
  get: <T,>(p: string) => request<T>("GET", p),
  post: <T,>(p: string, b?: unknown) => request<T>("POST", p, b ?? {}),
  put: <T,>(p: string, b: unknown) => request<T>("PUT", p, b),
  del: <T,>(p: string) => request<T>("DELETE", p),
};

export async function downloadCsv(path: string, filename: string): Promise<void> {
  const res = await fetch(`/api${path}`, { credentials: "same-origin", cache: "no-store" });
  if (!res.ok) throw new ApiError(res.status, "UNKNOWN", "export failed");
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}
