// Isolated scene model; not yet connected to storage, preview or television rendering.
// Client data must never supply arbitrary HTML, CSS, URLs or executable content.
export type SceneElement = {
  id: string; kind: 'text' | 'image' | 'block';
  x: number; y: number; width: number; height: number; visible: boolean; z: number;
  text?: string; imageId?: string | null; background?: string | null;
  fontId?: string | null; fontSize?: number; color?: string;
};
export type DesignerScene = { version: 1; elements: SceneElement[] };
export class InvalidDesignerScene extends Error {}
const idPattern = /^[A-Za-z0-9_-]{1,80}$/;
const colorPattern = /^#[0-9a-fA-F]{6}$/;
function fail(): never { throw new InvalidDesignerScene('Invalid designer scene'); }
function plain(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) return fail();
  const descriptors = Object.getOwnPropertyDescriptors(value);
  for (const key of Reflect.ownKeys(value)) if (typeof key !== 'string' || !keys.includes(key) || !descriptors[key]?.enumerable || !('value' in descriptors[key])) return fail();
  return value as Record<string, unknown>;
}
function number(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) return fail();
  return value;
}
/** Values are percentages of the screen, except font size in pixels and integer z-order. */
export function parseDesignerScene(value: unknown): DesignerScene {
  const scene = plain(value, ['version', 'elements']);
  if (scene.version !== 1 || !Array.isArray(scene.elements) || scene.elements.length > 200 || Reflect.ownKeys(scene.elements).length !== scene.elements.length + 1) return fail();
  const seen = new Set<string>();
  const elements = scene.elements.map((value, index): SceneElement => {
    const descriptor = Object.getOwnPropertyDescriptor(scene.elements, String(index));
    if (!descriptor?.enumerable || !('value' in descriptor)) return fail();
    const e = plain(value, ['id', 'kind', 'x', 'y', 'width', 'height', 'visible', 'z', 'text', 'imageId', 'background', 'fontId', 'fontSize', 'color']);
    if (typeof e.id !== 'string' || !idPattern.test(e.id) || seen.has(e.id)) return fail();
    seen.add(e.id);
    if (e.kind !== 'text' && e.kind !== 'image' && e.kind !== 'block') return fail();
    if (typeof e.visible !== 'boolean' || !Number.isInteger(e.z)) return fail();
    const result: SceneElement = { id: e.id, kind: e.kind, x: number(e.x, 0, 100), y: number(e.y, 0, 100), width: number(e.width, 0.1, 100), height: number(e.height, 0.1, 100), visible: e.visible, z: number(e.z, 0, 999) };
    if (result.x + result.width > 100 || result.y + result.height > 100) return fail();
    if ('text' in e) { if (e.kind !== 'text' || typeof e.text !== 'string' || e.text.length > 4000) return fail(); result.text = e.text; }
    if ('imageId' in e) { if (e.imageId !== null && (typeof e.imageId !== 'string' || !/^med-[a-z0-9]+-[a-z0-9]{1,8}$/.test(e.imageId))) return fail(); result.imageId = e.imageId as string | null; }
    if ('background' in e) { if (e.background !== null && (typeof e.background !== 'string' || !colorPattern.test(e.background))) return fail(); result.background = e.background as string | null; }
    if ('fontId' in e) { if (e.kind !== 'text' || (e.fontId !== null && (typeof e.fontId !== 'string' || !/^font-[0-9a-f]{32}$/.test(e.fontId)))) return fail(); result.fontId = e.fontId as string | null; }
    if ('fontSize' in e) { if (e.kind !== 'text') return fail(); result.fontSize = number(e.fontSize, 8, 300); }
    if ('color' in e) { if (e.kind !== 'text' || typeof e.color !== 'string' || !colorPattern.test(e.color)) return fail(); result.color = e.color; }
    return result;
  });
  return { version: 1, elements };
}
