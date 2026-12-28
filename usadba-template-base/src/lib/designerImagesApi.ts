/** Inactive API client: no route in the running application. */
export type ImageTarget = 'logo' | 'welcome' | 'checkout' | 'ornament';
export type ImagePurpose = 'logo' | 'background' | 'ornament';
export type ImageSelection = { kind: 'none' } | { kind: 'legacy' } | { kind: 'builtin'; path: string } | { kind: 'style'; style: string } | { kind: 'asset'; id: string; style?: string };
export interface DesignerImage { id: string; mime: string; size: number; url: string }
export const imagePurpose = (target: ImageTarget): ImagePurpose => {
  if (!['logo', 'welcome', 'checkout', 'ornament'].includes(target)) throw new Error('Invalid image target');
  return target === 'logo' ? 'logo' : target === 'ornament' ? 'ornament' : 'background';
};
function header(token: string): Record<string, string> { if (!token) throw new Error('Not signed in'); return { Authorization: `Bearer ${token}` }; }
function image(value: unknown): DesignerImage {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid image response');
  const item = value as Record<string, unknown>;
  if (typeof item.id !== 'string' || !/^med-[a-z0-9]+-[a-z0-9]{1,8}$/.test(item.id) ||
    item.url !== `/api/media/${item.id}` || typeof item.mime !== 'string' || !['image/png', 'image/jpeg', 'image/webp'].includes(item.mime) ||
    typeof item.size !== 'number' || !Number.isFinite(item.size) || item.size < 0) throw new Error('Invalid image response');
  return { id: item.id, url: item.url as string, mime: item.mime, size: item.size };
}
function selection(value: unknown): ImageSelection {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid selection');
  const s = value as Record<string, unknown>;
  if (s.kind === 'none' || s.kind === 'legacy') return { kind: s.kind };
  if (s.kind === 'builtin' && typeof s.path === 'string' && /^\/(logos|backgrounds)\/[a-zA-Z0-9_.-]+$/.test(s.path)) return { kind: 'builtin', path: s.path };
  if (s.kind === 'style' && typeof s.style === 'string' && ['default', 'classic', 'simple', 'none'].includes(s.style)) return { kind: 'style', style: s.style };
  if (s.kind === 'asset' && typeof s.id === 'string' && /^med-[a-z0-9]+-[a-z0-9]{1,8}$/.test(s.id) &&
    (s.style === undefined || (typeof s.style === 'string' && ['default', 'classic', 'simple', 'none', 'custom'].includes(s.style)))) {
    return s.style === undefined ? { kind: 'asset', id: s.id } : { kind: 'asset', id: s.id, style: s.style as string };
  }
  throw new Error('Invalid selection');
}
async function checked(response: Response, onUnauthorized?: () => void, signal?: AbortSignal) {
  if (!response.ok) { if (response.status === 401 && !signal?.aborted) onUnauthorized?.(); throw new Error('Designer request failed'); }
  return response.json();
}
const options = (token: string, signal?: AbortSignal): RequestInit => ({ headers: header(token), signal, cache: 'no-store', credentials: 'omit', redirect: 'error' });
export async function loadDesignerImages(token: string, target: ImageTarget, signal?: AbortSignal, onUnauthorized?: () => void): Promise<{ images: DesignerImage[]; selection: ImageSelection }> {
  const [list, selected] = await Promise.all([
    fetch(`/api/designer/images/${imagePurpose(target)}`, options(token, signal)).then(response => checked(response, onUnauthorized, signal)),
    fetch(`/api/designer/selection/${target}`, options(token, signal)).then(response => checked(response, onUnauthorized, signal)),
  ]);
  if (!list || !Array.isArray(list.images) || list.images.length > 100) throw new Error('Invalid image list');
  return { images: list.images.map(image), selection: selection(selected?.selection) };
}
export async function uploadDesignerImage(token: string, target: ImageTarget, file: File, signal?: AbortSignal, onUnauthorized?: () => void): Promise<DesignerImage> {
  const body = new FormData(); body.set('image', file);
  const response = await fetch(`/api/designer/images/${imagePurpose(target)}`, { ...options(token, signal), method: 'POST', body });
  return image(await checked(response, onUnauthorized, signal));
}
export async function selectDesignerImage(token: string, target: ImageTarget, id: string, expected: ImageSelection, signal?: AbortSignal, onUnauthorized?: () => void) {
  imagePurpose(target); // Runtime allowlist: never interpolate an arbitrary path into an authenticated request.
  const response = await fetch(`/api/designer/selection/${target}`, { ...options(token, signal), method: 'PUT', headers: { ...header(token), 'Content-Type': 'application/json' }, body: JSON.stringify({ assetId: id, expected }) });
  const result = await checked(response, onUnauthorized, signal);
  if (result?.liveUpdate !== 'requested' && result?.liveUpdate !== 'failed') throw new Error('Invalid save response');
  return { selection: selection(result.selection), liveUpdate: result.liveUpdate as 'requested' | 'failed' };
}
