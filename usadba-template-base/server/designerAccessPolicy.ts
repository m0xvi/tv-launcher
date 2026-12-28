/**
 * Inert groundwork for a future designer-only endpoint. It does not create a role,
 * authenticate a caller, validate values, authorize media, or enable any route.
 * Callers must independently enforce all of those checks before persisting anything.
 */
const EDITABLE_FIELDS = new Set([
  'name', 'subtitle', 'locationLabel', 'logoText', 'logoUrl', 'accentColor',
  'fontTheme', 'tvAppearance', 'defaultWelcomeImage', 'defaultCheckoutImage',
  'defaultWelcomeNote', 'farewellMessage', 'checkoutChecklist', 'amenities',
  'houseRules', 'guestGuide', 'customGuide', 'showWeather', 'showAmenities',
  'showHouseRules',
]);

/** Only checks top-level field names on a JSON object. Reject the whole mixed patch. */
export function hasOnlyDesignerEditableFields(input: unknown): boolean {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.getPrototypeOf(input) !== Object.prototype) return false;
  const keys = Reflect.ownKeys(input);
  return keys.length > 0 && keys.every(key => typeof key === 'string' && EDITABLE_FIELDS.has(key));
}
