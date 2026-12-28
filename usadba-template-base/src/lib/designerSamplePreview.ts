import type { projectDesignerView } from '../../server/designerView';
import { validateTvAppearance, type TvAppearance } from '../../server/tvAppearance';
import { designPreviewScreen, makeDesignPayload, validateGuidePreviewDraft, type GuidePreviewDraft, type DesignPreviewInput, type DesignPreviewScreen } from './designPreview';

/**
 * Adapter for the future designer UI. Takes the restricted projection, never a
 * real Property, room, device or credential. No save, fetch, or subscription.
 * Only image IDs obtained from the separately scoped image list should be passed
 * by the caller; this client-side adapter does not authorize resources. It never
 * puts credentials in URLs and never forwards custom font IDs.
 */
export type DesignerPreviewView = ReturnType<typeof projectDesignerView>;
export type DesignerPreviewImages = Partial<Record<'logo' | 'welcome' | 'ornament', string>>;
const imageId = (value: unknown): string | undefined => typeof value === 'string' && /^med-[a-z0-9]+-[a-z0-9]{1,8}$/.test(value) ? value : undefined;
export function designerSampleMessage(view: DesignerPreviewView, draft: TvAppearance | null, screen: DesignPreviewScreen, images: DesignerPreviewImages = {}, guide?: GuidePreviewDraft): DesignPreviewInput | null {
  if (!designPreviewScreen(screen) || !validateTvAppearance(draft)) return null;
  const checkedGuide = guide === undefined ? undefined : validateGuidePreviewDraft(guide);
  if (checkedGuide === null) return null;
  let appearance: TvAppearance | null = null;
  if (draft) {
    const { ornamentImageId: _image, customFonts: _customFonts, ...safe } = draft;
    appearance = JSON.parse(JSON.stringify(safe)) as TvAppearance;
  }
  const logo = imageId(images.logo); const background = imageId(images.welcome); const ornament = imageId(images.ornament);
  if (ornament) appearance = { ...(appearance ?? { version: 1, elements: {} }), ornamentStyle: 'custom', ornamentImageId: ornament };
  return {
    type: 'hotel-tv-design-preview', screen,
    name: view.name, subtitle: view.subtitle, locationLabel: view.locationLabel,
    defaultWelcomeNote: view.defaultWelcomeNote, logoText: view.logoText,
    fontTheme: view.fontTheme, showWifi: true, showWeather: view.showWeather !== false,
    defaultWelcomeImage: background ? `/api/media/${background}` : '/backgrounds/welcome-suite.svg',
    logoUrl: logo ? `/api/media/${logo}` : '', tvAppearance: appearance,
    ...(checkedGuide ? { guideDraft: checkedGuide } : {}),
  };
}

/** Reuse the TV's existing sample payload constructor; the real room is never consulted. */
export function makeDesignerSample(view: DesignerPreviewView, draft: TvAppearance | null, screen: DesignPreviewScreen, images?: DesignerPreviewImages) {
  const message = designerSampleMessage(view, draft, screen, images);
  return message ? makeDesignPayload(message) : null;
}
