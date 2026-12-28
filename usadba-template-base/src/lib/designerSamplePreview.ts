import type { projectDesignerView } from '../../server/designerView';
import { validateTvAppearance, type TvAppearance } from '../../server/tvAppearance';
import { designPreviewScreen, makeDesignPayload, type DesignPreviewInput, type DesignPreviewScreen } from './designPreview';

/**
 * Adapter for the future designer UI. Takes the restricted projection, never a
 * real Property, room, device or credential. No save, fetch, or subscription.
 * Custom asset IDs and URLs are deliberately withheld until separately scoped
 * media access is connected. This module does not authorize its input.
 */
export type DesignerPreviewView = ReturnType<typeof projectDesignerView>;
export function designerSampleMessage(view: DesignerPreviewView, draft: TvAppearance | null, screen: DesignPreviewScreen): DesignPreviewInput | null {
  if (!designPreviewScreen(screen) || !validateTvAppearance(draft)) return null;
  let appearance: TvAppearance | null = null;
  if (draft) {
    const { ornamentImageId: _image, customFonts: _customFonts, ...safe } = draft;
    appearance = JSON.parse(JSON.stringify(safe)) as TvAppearance;
  }
  return {
    type: 'hotel-tv-design-preview', screen,
    name: view.name, subtitle: view.subtitle, locationLabel: view.locationLabel,
    defaultWelcomeNote: view.defaultWelcomeNote, logoText: view.logoText,
    fontTheme: view.fontTheme, showWifi: true, showWeather: view.showWeather !== false,
    // Only bundled imagery; no resource identifier or caller-supplied URL.
    defaultWelcomeImage: '/backgrounds/welcome-suite.svg', logoUrl: '', tvAppearance: appearance,
  };
}

/** Reuse the TV's existing sample payload constructor; the real room is never consulted. */
export function makeDesignerSample(view: DesignerPreviewView, draft: TvAppearance | null, screen: DesignPreviewScreen) {
  const message = designerSampleMessage(view, draft, screen);
  return message ? makeDesignPayload(message) : null;
}
