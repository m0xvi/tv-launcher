import type { DraftTemplate } from '../../server/designerDraftTemplates';
import { DesignerRequestError } from './designerApi';

const endpoint = '/api/designer/drafts';
const draftId = /^draft-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
function parseDraft(value: unknown): DraftTemplate {
  if (!object(value) || typeof value.id !== 'string' || !draftId.test(value.id) || typeof value.propertyId !== 'string' || !value.propertyId || typeof value.name !== 'string' || !value.name.trim() || value.name.length > 120 ||
      !['draft', 'submitted', 'approved', 'rejected'].includes(String(value.status)) || !Number.isSafeInteger(value.revision) || Number(value.revision) < 1 || typeof value.updatedAt !== 'string' ||
      !object(value.content) || !object(value.baseline) || !object(value.visual) || !object(value.visual.scenes) || !object(value.visual.fonts) || !object(value.visual.images)) throw new DesignerRequestError(0);
  return value as DraftTemplate;
}
async function request(token: string, method: string, suffix: string, body: unknown, signal: AbortSignal, onUnauthorized?: () => void): Promise<unknown> {
  if (!token) throw new DesignerRequestError(401);
  const response = await fetch(endpoint + suffix, { method, signal, cache: 'no-store', credentials: 'omit', redirect: 'error',
    headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  if (!response.ok) { if (response.status === 401 && !signal.aborted) onUnauthorized?.(); throw new DesignerRequestError(response.status); }
  return response.json();
}
function suffix(id: string): string { if (!draftId.test(id)) throw new DesignerRequestError(0); return `/${id}`; }
function revision(value: number): number { if (!Number.isSafeInteger(value) || value < 1) throw new DesignerRequestError(0); return value; }
export function designerDraftApi(token: string, signal: AbortSignal, onUnauthorized?: () => void) {
  const call = (method: string, path = '', body?: unknown) => request(token, method, path, body, signal, onUnauthorized);
  return {
    async list(): Promise<DraftTemplate[]> { const value = await call('GET'); if (!object(value) || !Array.isArray(value.drafts) || value.drafts.length > 50) throw new DesignerRequestError(0); return value.drafts.map(parseDraft); },
    async create(name: string, content: DraftTemplate['content']): Promise<DraftTemplate> { return parseDraft(await call('POST', '', { name, content })); },
    async save(id: string, rev: number, name: string, content: DraftTemplate['content']): Promise<DraftTemplate> { return parseDraft(await call('PUT', suffix(id), { revision: revision(rev), name, content })); },
    async saveVisual(id: string, rev: number, visual: DraftTemplate['visual'], expectedScenes?: NonNullable<DraftTemplate['sceneBaseline']>): Promise<DraftTemplate> { return parseDraft(await call('PUT', `${suffix(id)}/visual`, { revision: revision(rev), visual, ...(expectedScenes ? { expectedScenes } : {}) })); },
    async submit(id: string, rev: number): Promise<DraftTemplate> { return parseDraft(await call('POST', `${suffix(id)}/submit`, { revision: revision(rev) })); },
    async remove(id: string, rev: number): Promise<void> { const value = await call('DELETE', suffix(id), { revision: revision(rev) }); if (!object(value) || value.ok !== true) throw new DesignerRequestError(0); },
  };
}
