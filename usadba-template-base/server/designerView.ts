import type { Property, CustomGuideNode } from './types.js';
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

function guideNode(node: CustomGuideNode, depth: number): CustomGuideNode {
  return {
    id: node.id,
    title: node.title,
    description: node.description,
    children: depth < 3 ? node.children.map(child => guideNode(child, depth + 1)) : [],
  };
}

export function projectDesignerView(property: Property) {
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
    checkoutChecklist: property.checkoutChecklist.map(item => item),
    amenities: property.amenities.map(item => ({ id: item.id, icon: item.icon, title: item.title, subtitle: item.subtitle })),
    houseRules: property.houseRules.map(item => ({ id: item.id, icon: item.icon, label: item.label })),
    guestGuide: property.guestGuide.map(item => ({ id: item.id, category: item.category, title: item.title, description: item.description, ...(item.highlight === undefined ? {} : { highlight: item.highlight }) })),
    customGuide: (property.customGuide ?? []).map(item => guideNode(item, 1)),
    showWeather: property.showWeather,
    showAmenities: property.showAmenities,
    showHouseRules: property.showHouseRules,
  };
}
