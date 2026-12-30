import { parseDesignerPatch } from '../../server/designerPatch';
import { parseDesignerScene, type DesignerScene } from '../../server/designerScene';
import type { DesignerPreviewView } from './designerSamplePreview';

// Local state candidate; no persistence, publication or resource authorization.
export type DraftScreen = 'home' | 'story' | 'guide' | 'guide-detail' | 'apps';
export type DraftWorkspace = {
  propertyId: string;
  base: DesignerPreviewView;
  changes: ReturnType<typeof parseDesignerPatch> | null;
  scenes: Partial<Record<DraftScreen, DesignerScene>>;
  fontSelections: { body: string | null; display: string | null };
  imageSelections: { logo: string | null; welcome: string | null; checkout: string | null; ornament: string | null };
};
export type DraftWorkspaceAction =
  | { type: 'patch'; patch: unknown }
  | { type: 'scene'; screen: DraftScreen; scene: unknown }
  | { type: 'font'; slot: 'body' | 'display'; id: string | null }
  | { type: 'image'; target: keyof DraftWorkspace['imageSelections']; id: string | null }
  | { type: 'reset'; view: DesignerPreviewView };

export function createDraftWorkspace(view: DesignerPreviewView): DraftWorkspace {
  return { propertyId: view.id, base: structuredClone(view), changes: null, scenes: {}, fontSelections: { body: null, display: null }, imageSelections: { logo: null, welcome: null, checkout: null, ornament: null } };
}
/** Reducer keeps all sections on one snapshot; server must separately recheck every asset and permission. */
export function reduceDraftWorkspace(state: DraftWorkspace, action: DraftWorkspaceAction): DraftWorkspace {
  switch (action.type) {
    case 'reset': return createDraftWorkspace(action.view);
    case 'patch': return { ...state, changes: { ...(state.changes ?? {}), ...parseDesignerPatch(action.patch) } };
    case 'scene': {
      if (!['home', 'story', 'guide', 'guide-detail', 'apps'].includes(action.screen)) throw new Error('Invalid screen');
      return { ...state, scenes: { ...state.scenes, [action.screen]: parseDesignerScene(action.scene) } };
    }
    case 'font': {
      if ((action.slot !== 'body' && action.slot !== 'display') || (action.id !== null && !/^font-[0-9a-f]{32}$/.test(action.id))) throw new Error('Invalid font');
      return { ...state, fontSelections: { ...state.fontSelections, [action.slot]: action.id } };
    }
    case 'image': {
      if (!['logo', 'welcome', 'checkout', 'ornament'].includes(action.target) || (action.id !== null && !/^med-[a-z0-9]+-[a-z0-9]{1,8}$/.test(action.id))) throw new Error('Invalid image');
      return { ...state, imageSelections: { ...state.imageSelections, [action.target]: action.id } };
    }
  }
}
/** No guest, room, credentials or server-only fields are added. */
export function draftPreviewView(state: DraftWorkspace): DesignerPreviewView {
  return { ...state.base, ...(state.changes ?? {}), id: state.propertyId } as DesignerPreviewView;
}
