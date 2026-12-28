import { isDeepStrictEqual } from 'node:util';
import type { Property } from './types.js';
import { parseDesignerPatch } from './designerPatch.js';
import { validateTvAppearance, type TvAppearance } from './tvAppearance.js';

/**
 * Experimental data projection only, not connected to a route. The caller must
 * authorize a live account and its non-archived property before using it. This is
 * not a preview payload, a write validator, or a media authorization check.
 * Deliberately omit all URLs, ornament IDs and custom font IDs until their
 * ownership/publicity rules have been implemented and verified independently.
 */
function visualAppearance(value: Property['tvAppearance']): TvAppearance | null {
  if (value == null || !validateTvAppearance(value)) return null;
  const { ornamentImageId: _image, customFonts: _fonts, ...safe } = value;
  // validateTvAppearance strictly checks nested keys, numeric bounds and font names.
  return JSON.parse(JSON.stringify(safe)) as TvAppearance;
}

// Only expose and edit a list if the strict parser can reproduce it exactly.
// A truncated or lossy projection must never become the baseline for a write.
export type DesignerListField = 'guestGuide' | 'customGuide' | 'amenities' | 'houseRules' | 'checkoutChecklist';
export type DesignerOtherListField = Exclude<DesignerListField, 'guestGuide' | 'customGuide'>;
export function compatibleDesignerList(value: unknown, field: DesignerListField): boolean {
  try { return isDeepStrictEqual(parseDesignerPatch({ [field]: value })[field], value); }
  catch { return false; }
}
export const compatibleDesignerGuide = compatibleDesignerList;

export function projectDesignerView(property: Property) {
  const guestGuideSafe = compatibleDesignerGuide(property.guestGuide, 'guestGuide');
  const customGuide = property.customGuide === undefined ? [] : property.customGuide;
  const customGuideSafe = compatibleDesignerGuide(customGuide, 'customGuide');
  const otherLists: DesignerOtherListField[] = ['amenities', 'houseRules', 'checkoutChecklist'];
  const incompatibleLists = otherLists.filter(field => !compatibleDesignerList(property[field], field));
  return {
    id: property.id,
    name: property.name,
    subtitle: property.subtitle,
    locationLabel: property.locationLabel,
    logoText: property.logoText,
    accentColor: property.accentColor,
    fontTheme: property.fontTheme,
    tvAppearance: visualAppearance(property.tvAppearance),
    defaultWelcomeNote: property.defaultWelcomeNote,
    farewellMessage: property.farewellMessage,
    checkoutChecklist: incompatibleLists.includes('checkoutChecklist') ? [] : parseDesignerPatch({ checkoutChecklist: property.checkoutChecklist }).checkoutChecklist!,
    amenities: incompatibleLists.includes('amenities') ? [] : parseDesignerPatch({ amenities: property.amenities }).amenities!,
    houseRules: incompatibleLists.includes('houseRules') ? [] : parseDesignerPatch({ houseRules: property.houseRules }).houseRules!,
    ...(incompatibleLists.length ? { incompatibleLists } : {}),
    guestGuide: guestGuideSafe ? parseDesignerPatch({ guestGuide: property.guestGuide }).guestGuide! : [],
    customGuide: customGuideSafe ? parseDesignerPatch({ customGuide }).customGuide! : [],
    ...(!guestGuideSafe || !customGuideSafe ? { guideReadOnly: true as const } : {}),
    showWeather: property.showWeather,
    showAmenities: property.showAmenities,
    showHouseRules: property.showHouseRules,
  };
}
