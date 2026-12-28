/** Inactive client candidate. The application does not mount these endpoints. */
export class DesignerSessionError extends Error {
  constructor(public readonly status: number) { super('Designer session request failed'); }
}
export async function loginDesigner(email: string, password: string, signal: AbortSignal): Promise<string> {
  const response = await fetch('/api/designer/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }),
    signal, cache: 'no-store', credentials: 'omit', redirect: 'error',
  });
  if (!response.ok) throw new DesignerSessionError(response.status);
  const value: unknown = await response.json();
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 1 ||
      typeof (value as { token?: unknown }).token !== 'string' || !/^dls_[A-Za-z0-9_-]{43}$/.test((value as { token: string }).token)) throw new DesignerSessionError(0);
  return (value as { token: string }).token;
}
export async function logoutDesigner(token: string, signal: AbortSignal): Promise<void> {
  if (!/^dls_[A-Za-z0-9_-]{43}$/.test(token)) throw new DesignerSessionError(0);
  const response = await fetch('/api/designer/logout', {
    method: 'POST', headers: { Authorization: `Bearer ${token}` }, signal,
    cache: 'no-store', credentials: 'omit', redirect: 'error',
  });
  if (response.status !== 204) throw new DesignerSessionError(response.status);
}
