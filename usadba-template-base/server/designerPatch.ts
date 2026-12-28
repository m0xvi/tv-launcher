import type { AmenityItem, CustomGuideNode, GuestGuideItem, HouseRuleItem, Property } from './types.js';
import { validateTvAppearance, type TvAppearance } from './tvAppearance.js';

/**
 * Experimental strict parser, not a permission check and not wired to an API.
 * Resource references remain unsupported. Appearance can only change its
 * non-resource fields; the writer must merge protected references separately.
 */
export class InvalidDesignerPatch extends Error {}
function invalid(): never { throw new InvalidDesignerPatch('Invalid or unsupported designer patch'); }
function record(value: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) return invalid();
  const descriptors = Object.getOwnPropertyDescriptors(value);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || !allowed.includes(key) || !descriptors[key]?.enumerable || !('value' in descriptors[key])) return invalid();
  }
  return value as Record<string, unknown>;
}
function text(value: unknown, max: number, required = false): string {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) return invalid();
  return value;
}
function id(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(value)) return invalid();
  return value;
}
function list(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) return invalid();
  // HTTP JSON produces dense arrays; reject holes, accessors and extra properties.
  if (Reflect.ownKeys(value).length !== value.length + 1) return invalid();
  for (let i = 0; i < value.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
    if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) return invalid();
  }
  return value;
}
function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) return invalid();
  return value as T;
}
function unique<T extends { id: string }>(values: T[]): T[] {
  if (new Set(values.map(value => value.id)).size !== values.length) return invalid();
  return values;
}

function appearance(value: unknown): TvAppearance | null {
  if (value === null) return null;
  // Reject accessors, prototypes and non-JSON data before validating nested bounds.
  const plain = (node: unknown, depth: number): void => {
    if (depth > 6) return invalid();
    if (node === null || typeof node === 'string' || typeof node === 'boolean' || (typeof node === 'number' && Number.isFinite(node))) return;
    if (!node || typeof node !== 'object' || Array.isArray(node) || Object.getPrototypeOf(node) !== Object.prototype) return invalid();
    for (const key of Reflect.ownKeys(node)) {
      if (typeof key !== 'string') return invalid();
      const descriptor = Object.getOwnPropertyDescriptor(node, key);
      if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) return invalid();
      plain(descriptor.value, depth + 1);
    }
  };
  plain(value, 0);
  if (!validateTvAppearance(value) || value === null || Object.hasOwn(value, 'ornamentImageId') || Object.hasOwn(value, 'customFonts')) return invalid();
  return JSON.parse(JSON.stringify(value)) as TvAppearance;
}

const FIELDS = ['name', 'subtitle', 'locationLabel', 'logoText', 'accentColor', 'fontTheme', 'tvAppearance', 'defaultWelcomeNote', 'farewellMessage', 'checkoutChecklist', 'amenities', 'houseRules', 'guestGuide', 'customGuide', 'showWeather', 'showAmenities', 'showHouseRules'] as const;

/** Parse all-or-nothing; returned arrays and objects never alias the input. */
export function parseDesignerPatch(input: unknown): Partial<Property> {
  const source = record(input, FIELDS);
  if (!Object.keys(source).length) return invalid();
  const result: Partial<Property> = {};
  for (const [key, value] of Object.entries(source)) {
    switch (key) {
      case 'name': result.name = text(value, 120, true); break;
      case 'subtitle': result.subtitle = text(value, 200); break;
      case 'locationLabel': result.locationLabel = text(value, 200); break;
      case 'logoText': result.logoText = text(value, 120); break;
      case 'defaultWelcomeNote': result.defaultWelcomeNote = text(value, 4000); break;
      case 'farewellMessage': result.farewellMessage = text(value, 4000); break;
      case 'accentColor':
        if (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value)) return invalid();
        result.accentColor = value; break;
      case 'fontTheme': result.fontTheme = oneOf(value, ['heritage', 'editorial', 'modern'] as const); break;
      case 'tvAppearance': result.tvAppearance = appearance(value); break;
      case 'showWeather': case 'showAmenities': case 'showHouseRules':
        if (typeof value !== 'boolean') return invalid();
        result[key] = value; break;
      case 'checkoutChecklist': result.checkoutChecklist = list(value, 30).map(item => text(item, 300, true)); break;
      case 'amenities': result.amenities = unique(list(value, 30).map(item => {
        const entry = record(item, ['id', 'icon', 'title', 'subtitle']);
        return { id: id(entry.id), icon: oneOf(entry.icon, ['wifi', 'tv', 'gym', 'pool', 'kitchen', 'spa', 'parking', 'concierge'] as const), title: text(entry.title, 120, true), subtitle: text(entry.subtitle, 300) } satisfies AmenityItem;
      })); break;
      case 'houseRules': result.houseRules = unique(list(value, 30).map(item => {
        const entry = record(item, ['id', 'icon', 'label']);
        return { id: id(entry.id), icon: oneOf(entry.icon, ['no-smoking', 'no-visitors', 'no-pets', 'quiet', 'moon', 'info'] as const), label: text(entry.label, 300, true) } satisfies HouseRuleItem;
      })); break;
      case 'guestGuide': result.guestGuide = unique(list(value, 200).map(item => {
        const entry = record(item, ['id', 'category', 'title', 'description', 'highlight']);
        const output: GuestGuideItem = { id: id(entry.id), category: oneOf(entry.category, ['room', 'dining', 'local', 'services'] as const), title: text(entry.title, 120, true), description: text(entry.description, 4000) };
        if (Object.hasOwn(entry, 'highlight')) output.highlight = text(entry.highlight, 300);
        return output;
      })); break;
      case 'customGuide': {
        const seen = new Set<string>(); let count = 0;
        const nodes = (inputNodes: unknown, depth: number): CustomGuideNode[] => list(inputNodes, 30).map(item => {
          if (depth > 3 || ++count > 200) return invalid();
          const entry = record(item, ['id', 'title', 'description', 'children']);
          const nodeId = id(entry.id); if (seen.has(nodeId)) return invalid(); seen.add(nodeId);
          return { id: nodeId, title: text(entry.title, 120, true), description: text(entry.description, 4000), children: nodes(entry.children, depth + 1) };
        });
        result.customGuide = nodes(value, 1); break;
      }
      default: return invalid();
    }
  }
  return result;
}
