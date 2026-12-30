import type { DraftTemplate } from '../../server/designerDraftTemplates';
import { getAuthToken } from './api';

type ReviewDraft = Pick<DraftTemplate, 'id' | 'name' | 'status' | 'revision' | 'updatedAt' | 'content' | 'baseline' | 'visual'>;
type Result = { draft: ReviewDraft; liveUpdate: 'requested' | 'failed' | 'not_requested' };
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
function parseDraft(value: unknown): ReviewDraft {
  if (!object(value) || typeof value.id !== 'string' || !/^draft-[a-f0-9-]{36}$/.test(value.id) || typeof value.name !== 'string' || value.name.length > 120 ||
      !['submitted', 'approved', 'rejected'].includes(String(value.status)) || !Number.isSafeInteger(value.revision) || Number(value.revision) < 1 || typeof value.updatedAt !== 'string' ||
      !object(value.content) || !object(value.baseline) || !object(value.visual) || !object(value.visual.scenes) || !object(value.visual.fonts) || !object(value.visual.images)) throw new Error('Invalid response');
  return value as ReviewDraft;
}
function base(propertyId: string): string {
  if (!propertyId || propertyId.length > 200) throw new Error('Invalid property');
  return `/api/admin/properties/${encodeURIComponent(propertyId)}/designer-drafts`;
}
async function request(url: string, signal: AbortSignal, revision?: number): Promise<unknown> {
  const token = getAuthToken(); if (!token) throw new Error('Authentication required');
  const response = await fetch(url, { method: revision === undefined ? 'GET' : 'POST', signal, cache: 'no-store', redirect: 'error', credentials: 'omit',
    headers: { Authorization: `Bearer ${token}`, ...(revision === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(revision === undefined ? {} : { body: JSON.stringify({ revision }) }),
  });
  if (!response.ok) throw new Error('Review request failed');
  return response.json();
}
/** Candidate client for the scoped admin review router; not mounted yet. */
export async function listDesignerDraftReviews(propertyId: string, signal: AbortSignal): Promise<ReviewDraft[]> {
  const data = await request(base(propertyId), signal);
  if (!object(data) || !Array.isArray(data.drafts) || data.drafts.length > 50) throw new Error('Invalid response');
  return data.drafts.map(parseDraft);
}
export async function reviewDesignerDraft(propertyId: string, id: string, revision: number, action: 'approve' | 'reject', signal: AbortSignal): Promise<Result> {
  if (!/^draft-[a-f0-9-]{36}$/.test(id) || !Number.isSafeInteger(revision) || revision < 1 || (action !== 'approve' && action !== 'reject')) throw new Error('Invalid review');
  const data = await request(`${base(propertyId)}/${encodeURIComponent(id)}/${action}`, signal, revision);
  if (!object(data) || !['requested', 'failed', 'not_requested'].includes(String(data.liveUpdate))) throw new Error('Invalid response');
  return { draft: parseDraft(data.draft), liveUpdate: data.liveUpdate as Result['liveUpdate'] };
}
