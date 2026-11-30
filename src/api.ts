let token = '';
export const setAuthToken = (t: string) => { token = t; };
let offset = 0; // server clock minus local clock, so countdowns match the server even if a phone's clock is wrong
export const syncClock = (serverNow?: number) => { if (typeof serverNow === 'number') offset = serverNow - Date.now(); };
export const nowMs = () => Date.now() + offset;

export class ApiError extends Error { status: number; constructor(message: string, status: number) { super(message); this.status = status; } }

export async function api(path: string, opts: { method?: string; body?: any } = {}) {
  let r: Response;
  try {
    r = await fetch('/api' + path, {
      method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'),
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch { throw new ApiError('Cannot reach the server. Check your connection.', 0); }
  const d = await r.json().catch(() => ({}));
  if (typeof d.now === 'number') syncClock(d.now);
  if (!r.ok) throw new ApiError(d.error || `Request failed (${r.status})`, r.status);
  return d;
}
