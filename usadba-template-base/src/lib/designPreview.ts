import type { Property, TvPayload } from '../../server/types';
import { validateTvAppearance, type TvAppearance } from '../../server/tvAppearance';

export type DesignPreviewScreen = 'home' | 'story' | 'guide' | 'guide-detail' | 'apps';
export function designPreviewScreen(value: unknown): DesignPreviewScreen | null {
  return value === 'home' || value === 'story' || value === 'guide' || value === 'guide-detail' || value === 'apps' ? value : null;
}

/** Explicit public design fields only. Never post Wi-Fi credentials, guests or room tokens. */
export interface DesignPreviewInput {
  type: 'hotel-tv-design-preview';
  screen: DesignPreviewScreen;
  name: string;
  subtitle: string;
  locationLabel: string;
  defaultWelcomeNote: string;
  defaultWelcomeImage: string;
  logoUrl: string;
  logoText: string;
  fontTheme: Property['fontTheme'];
  showWifi: boolean;
  showWeather: boolean;
  tvAppearance: TvAppearance | null;
}

function safeText(v: unknown, max: number): string { return typeof v === 'string' ? v.slice(0, max) : ''; }
function safeAsset(v: unknown): string {
  const value = safeText(v, 300);
  return /^\/(?:backgrounds|logos)\/[a-zA-Z0-9_.-]+$/.test(value) || /^\/api\/media\/[a-zA-Z0-9_-]+$/.test(value) ? value : '';
}

export function previewMessage(property: Property, appearance: TvAppearance | null, screen: DesignPreviewScreen = 'home'): DesignPreviewInput {
  return {
    type: 'hotel-tv-design-preview', screen, name: safeText(property.name, 120), subtitle: safeText(property.subtitle, 160),
    locationLabel: safeText(property.locationLabel, 160), defaultWelcomeNote: safeText(property.defaultWelcomeNote, 1000),
    defaultWelcomeImage: safeAsset(property.defaultWelcomeImage), logoUrl: safeAsset(property.logoUrl), logoText: safeText(property.logoText, 80),
    fontTheme: property.fontTheme, showWifi: property.showWifi !== false, showWeather: property.showWeather !== false,
    tvAppearance: validateTvAppearance(appearance) ? appearance : null,
  };
}

/** Re-check every field in the receiving frame; data is ephemeral and contains no real stay. */
export function makeDesignPayload(input: unknown): TvPayload | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const message = input as Partial<DesignPreviewInput>;
  if (message.type !== 'hotel-tv-design-preview' || !designPreviewScreen(message.screen) || !validateTvAppearance(message.tvAppearance)) return null;
  const fontTheme = message.fontTheme === 'modern' || message.fontTheme === 'editorial' ? message.fontTheme : 'heritage';
  const property: Property = {
    id: 'design-preview', name: safeText(message.name, 120), subtitle: safeText(message.subtitle, 160), locationLabel: safeText(message.locationLabel, 160),
    type: 'hotel', logoText: safeText(message.logoText, 80), logoUrl: safeAsset(message.logoUrl), latitude: 0, longitude: 0,
    timezone: 'UTC', defaultCheckoutTime: '11:00', wifiSsid: '', wifiPassword: '', whatsappContact: '', accentColor: '#294638',
    fontTheme, showWifi: message.showWifi !== false, showWeather: message.showWeather !== false,
    tvAppearance: message.tvAppearance, defaultWelcomeImage: safeAsset(message.defaultWelcomeImage), defaultCheckoutImage: '',
    defaultWelcomeNote: safeText(message.defaultWelcomeNote, 1000), checkoutChecklist: [], farewellMessage: '', amenities: [], houseRules: [], quietHours: '', guestGuide: message.screen === 'guide' || message.screen === 'guide-detail' ? [
      { id: 'sample-room', category: 'room', title: 'Пример номера', description: 'Пример описания удобств номера для гостей.', highlight: 'Образец' },
      { id: 'sample-dining', category: 'dining', title: 'Пример ресторана', description: 'Пример информации для посетителей ресторана.' },
      { id: 'sample-services', category: 'services', title: 'Пример услуг', description: 'Пример информации об услугах отеля.' },
      { id: 'sample-local', category: 'local', title: 'Пример места', description: 'Пример описания места поблизости.' },
    ] : [],
  };
  return {
    property, room: { id: 'design-preview', stay: null } as TvPayload['room'], resolvedMode: 'vacant', modeTimeline: [],
    effectiveWifi: { ssid: 'Пример сети', password: 'Пример пароля', security: 'WPA', hidden: false },
    weather: { status: 'unavailable', currentTemp: null, condition: null, locationLabel: '', provider: '', updatedAt: null, days: [] },
    serverTime: new Date().toISOString(), conciergePath: null, checkoutDeadline: null,
  };
}
