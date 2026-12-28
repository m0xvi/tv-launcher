import { getDb } from './db.js';
import type { Property } from './types.js';
import { projectDesignerView, type DesignerOtherListField } from './designerView.js';
import { designerListStorageSafe } from './designerListStorage.js';

export function designerGuideStorageSafe(property: Property): boolean { return designerListStorageSafe(property, 'guestGuide', getDb()); }
export function projectStoredDesignerView(property: Property) {
  const view = projectDesignerView(property);
  const incompatibleLists = new Set<DesignerOtherListField>(view.incompatibleLists ?? []);
  for (const field of ['amenities', 'houseRules', 'checkoutChecklist'] as const) {
    if (!designerListStorageSafe(property, field, getDb())) incompatibleLists.add(field);
  }
  return {
    ...view,
    ...(designerGuideStorageSafe(property) ? {} : { guestGuide: [], guideReadOnly: true as const }),
    ...(incompatibleLists.size ? { incompatibleLists: [...incompatibleLists] } : {}),
    ...(incompatibleLists.has('amenities') ? { amenities: [] } : {}),
    ...(incompatibleLists.has('houseRules') ? { houseRules: [] } : {}),
    ...(incompatibleLists.has('checkoutChecklist') ? { checkoutChecklist: [] } : {}),
  };
}
