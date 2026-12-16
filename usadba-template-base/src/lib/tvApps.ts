import { isAllowedGuestPackage } from '../../server/guestAppPolicy';
export type LaunchableApp = { name: string; packageName: string; icon?: string };

/** Accept only app names and Android package identifiers from the native bridge. */
export function parseLaunchableApps(json: string): LaunchableApp[] {
  const value: unknown = JSON.parse(json);
  if (!Array.isArray(value)) throw new Error('Invalid application list');
  const seen = new Set<string>();
  return value.filter((item): item is LaunchableApp => {
    if (!item || typeof item.name !== 'string' || typeof item.packageName !== 'string') return false;
    if (!item.name.trim() || item.name.length > 255 || item.packageName.length > 255 ||
        !/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(item.packageName) || seen.has(item.packageName)) return false;
    seen.add(item.packageName);
    if (typeof item.icon !== 'string' || item.icon.length > 100_000 ||
        !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(item.icon)) delete item.icon;
    return true;
  });
}

/** Guest-facing entertainment only. IDs are exact; hiding a tile is not kiosk security. */
export const GUEST_ENTERTAINMENT_PACKAGES = new Set([
  'com.google.android.youtube.tv',
  'com.netflix.ninja',
  'com.amazon.amazonvideo.livingroom',
  'ru.kinopoisk.tv',
  'ru.ivi.client',
  'ru.rt.video.app.tv',
  'ru.rutube.app',
  'com.vk.tv',
  'ru.more.play',
]);

export function guestEntertainmentApps(apps: LaunchableApp[], allowed?: readonly string[]): LaunchableApp[] {
  const packages = allowed === undefined ? GUEST_ENTERTAINMENT_PACKAGES : new Set(allowed);
  return apps.filter(app => packages.has(app.packageName) && isAllowedGuestPackage(app.packageName));
}
