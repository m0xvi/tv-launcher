import type { DesignerPreviewView } from './designerSamplePreview';
import type { DesignerTextSave } from '../components/admin/DesignerTextEditor';
import type { DesignerAppearanceSave } from '../components/admin/DesignerAppearanceEditor';
import type { DesignerGuideSave } from '../components/admin/DesignerGuideEditor';

/** Inactive integration candidate; the application does not mount this endpoint. */
const VIEW_URL = '/api/designer/view';
export class DesignerRequestError extends Error {
  constructor(public readonly status: number) { super('Designer request failed'); }
}
function viewFrom(value: unknown): DesignerPreviewView {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new DesignerRequestError(0);
  const v = value as Record<string, unknown>;
  if (typeof v.id !== 'string' || !v.id || typeof v.name !== 'string' || typeof v.subtitle !== 'string' ||
      typeof v.locationLabel !== 'string' || typeof v.logoText !== 'string' || typeof v.defaultWelcomeNote !== 'string') throw new DesignerRequestError(0);
  if (v.incompatibleLists !== undefined && (!Array.isArray(v.incompatibleLists) || v.incompatibleLists.some(field => !['amenities', 'houseRules', 'checkoutChecklist'].includes(field)))) throw new DesignerRequestError(0);
  if (v.guideReadOnly !== undefined && v.guideReadOnly !== true) throw new DesignerRequestError(0);
  return value as DesignerPreviewView;
}
function headers(token: string): Record<string, string> {
  if (!token) throw new DesignerRequestError(401);
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
}
export async function fetchDesignerView(token: string, signal?: AbortSignal, onUnauthorized?: () => void): Promise<DesignerPreviewView> {
  const response = await fetch(VIEW_URL, { method: 'GET', headers: headers(token), signal, cache: 'no-store', credentials: 'omit', redirect: 'error' });
  if (!response.ok) { if (response.status === 401 && !signal?.aborted) onUnauthorized?.(); throw new DesignerRequestError(response.status); }
  return viewFrom(await response.json());
}
/** propertyId is checked against the response only; the server derives scope from the account. */
function makeSave(token: string, onUnauthorized?: () => void): DesignerTextSave & DesignerAppearanceSave & DesignerGuideSave {
  return async (propertyId, patch, expected) => {
    const response = await fetch(VIEW_URL, { method: 'PUT', headers: headers(token), body: JSON.stringify({ patch, expected }), cache: 'no-store', credentials: 'omit', redirect: 'error' });
    if (!response.ok) { if (response.status === 401) onUnauthorized?.(); throw new DesignerRequestError(response.status); }
    const result = await response.json() as { view?: unknown; liveUpdate?: unknown };
    const view = viewFrom(result?.view);
    if (view.id !== propertyId || (result.liveUpdate !== 'requested' && result.liveUpdate !== 'failed')) throw new DesignerRequestError(0);
    return { view, liveUpdate: result.liveUpdate };
  };
}
export const makeDesignerTextSave = (token: string, onUnauthorized?: () => void): DesignerTextSave => makeSave(token, onUnauthorized);
export const makeDesignerAppearanceSave = (token: string, onUnauthorized?: () => void): DesignerAppearanceSave => makeSave(token, onUnauthorized);
export const makeDesignerGuideSave = (token: string, onUnauthorized?: () => void): DesignerGuideSave => makeSave(token, onUnauthorized);
