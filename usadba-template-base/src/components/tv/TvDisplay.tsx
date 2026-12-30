import { useCustomTvFont } from '../../lib/useCustomTvFont';
import { createSceneFontLoader } from '../../lib/designerSceneFont';
import { useSceneImages } from '../../lib/useSceneImages';
import { DesignerSceneLayer } from './DesignerSceneLayer';
import { useOfflineOrnament } from '../../lib/useOfflineOrnament';
import { homeOffsetStyle } from '../../lib/tvAppearancePosition';
import { homeSize, tvBodyFont, tvDisplayFont, tvDisplayFontFallback } from '../../lib/tvAppearanceControls';
import { tvBackground, tvLogo } from '../../lib/tvBackground';
import { parseLaunchableApps } from '../../lib/tvApps';
import { findPilotSystemApp } from '../../lib/tvSystemApps';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { tvKey } from '../../lib/tvKeys';
import { homeScreenAction } from '../../lib/tvHomeNavigation';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ChevronDown, Home, Film, Grid2X2, Tv, Utensils, BookOpen } from 'lucide-react';
import type { TvPayload } from '../../../server/types';
import type { DesignPreviewScreen } from '../../lib/designPreview';
import {
  TvAccessError,
  clearCachedTvPayload,
  clearDeviceToken,
  effectiveTvMode,
  fetchTvPayload,
  getCachedTvPayload,
  getDeviceToken,
  openTicketedStream,
  sendHeartbeatApi,
  tvAuthHeaders,
  sendTvEventApi,
  setCachedTvPayload,
} from '../../lib/api';
import { GuestGuideModal } from './GuestGuideModal';
import { WeatherCard } from './WeatherCard';
import { WifiQrCard } from './WifiQrCard';
import { CornerOrnament, Flourish } from './Ornament';

function formatShortDate(isoDate: string): string {
  if (!isoDate) return '';
  const d = new Date(`${isoDate}T12:00:00Z`);
  return new Intl.DateTimeFormat('ru-RU', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(d);
}

function calcNights(checkIn: string, checkOut: string): number {
  const a = new Date(`${checkIn}T00:00:00Z`).getTime();
  const b = new Date(`${checkOut}T00:00:00Z`).getTime();
  const diff = Math.round((b - a) / (1000 * 60 * 60 * 24));
  return Math.max(1, diff || 1);
}

const TV_APP_VERSION = '2.3.0';

const SIDE_NAV = [
  { id: 'home', label: 'Главный экран', icon: Home },
  { id: 'tv', label: 'ТВ-каналы', icon: Tv },
  { id: 'video', label: 'Видео на устройстве', icon: Film },
  { id: 'dining', label: 'Меню ресторана', icon: Utensils },
  { id: 'guide', label: 'Гид по отелю', icon: BookOpen },
  { id: 'apps', label: 'Приложения', icon: Grid2X2 },
] as const;
type GuideTab = 'all' | 'dining' | 'apps';

export function TvDisplay({ designPreview, designPreviewScreen = 'home' }: { designPreview?: TvPayload; designPreviewScreen?: DesignPreviewScreen } = {}) {
  const isDesignPreview = designPreview !== undefined;
  const navigate = useNavigate();
  const { roomId = '' } = useParams();
  const [searchParams] = useSearchParams();
  const platform = searchParams.get('platform') || 'smart-tv';
  // Admin preview: short-lived token in the URL, never persisted, never cached.
  const previewToken = searchParams.get('preview');

  const [loadedPayload, setPayload] = useState<TvPayload | null>(() =>
    isDesignPreview || previewToken ? null : getCachedTvPayload(roomId)
  );
  const payload = designPreview ?? loadedPayload;
  const ornamentId = payload?.property.tvAppearance?.ornamentStyle === 'custom' ? payload.property.tvAppearance.ornamentImageId : undefined;
  const cachedOrnament = useOfflineOrnament(ornamentId, !isDesignPreview && !previewToken);
  const bodyFontId = payload?.property.tvAppearance?.customFonts?.body;
  const displayFontId = payload?.property.tvAppearance?.customFonts?.display;
  const bodyFont = useCustomTvFont(roomId, bodyFontId, previewToken, !isDesignPreview, 'body');
  const separateDisplayFont = useCustomTvFont(roomId, displayFontId, previewToken, !isDesignPreview && displayFontId !== bodyFontId, 'display');
  const displayFont = displayFontId && displayFontId === bodyFontId ? bodyFont : separateDisplayFont;
  const sceneFontLoader = useMemo(() => isDesignPreview ? undefined : createSceneFontLoader(roomId, previewToken), [isDesignPreview, roomId, previewToken]);
  const sceneImages = useSceneImages(payload?.designerScenes, roomId, !isDesignPreview && !previewToken);
  const [error, setError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(true);
  const [guideOpen, setGuideOpen] = useState(isDesignPreview && (designPreviewScreen === 'guide' || designPreviewScreen === 'guide-detail' || designPreviewScreen === 'apps'));
  const [guideInitialTab, setGuideInitialTab] = useState<GuideTab>('all');
  const [hotelInfoOpen, setHotelInfoOpen] = useState(isDesignPreview && designPreviewScreen === 'story');
  const [sideIndex, setSideIndex] = useState<number | null>(null);
  const [sideMessage, setSideMessage] = useState<string | null>(null);
  // Reload a newly deployed build only while the guest is idle on the home screen.
  // The entry script has a content hash; failures (including offline mode) are harmless.
  useEffect(() => {
    if (isDesignPreview || guideOpen || previewToken || window.AndroidBridge?.hasBundledFrontend?.()) return;
    const loaded = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.getAttribute('src');
    if (!loaded || !loaded.includes('/assets/')) return;
    let lastInput = Date.now();
    let disposed = false;
    const markInput = () => { lastInput = Date.now(); };
    const check = async () => {
      if (Date.now() - lastInput < 60_000) return;
      try {
        const response = await fetch('/', { cache: 'no-store' });
        if (!response.ok) return;
        const html = await response.text();
        const next = new DOMParser().parseFromString(html, 'text/html')
          .querySelector<HTMLScriptElement>('script[type="module"][src]')?.getAttribute('src');
        if (!disposed && Date.now() - lastInput >= 60_000 && next && next.includes('/assets/') && next !== loaded) {
          window.location.reload();
        }
      } catch { /* Offline: keep the current screen. */ }
    };
    window.addEventListener('keydown', markInput);
    window.addEventListener('pointerdown', markInput);
    const timer = window.setInterval(check, 60_000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.removeEventListener('keydown', markInput);
      window.removeEventListener('pointerdown', markInput);
    };
  }, [guideOpen, previewToken, isDesignPreview]);

  const openGuideAt = useCallback((tab: GuideTab) => {
    setGuideInitialTab(tab);
    setGuideOpen(true);
    if (!isDesignPreview) sendTvEventApi(roomId, 'guide_open', previewToken);
  }, [roomId, previewToken, isDesignPreview]);
  const activateSide = useCallback((index: number) => {
    if (isDesignPreview) return;
    const item = SIDE_NAV[index];
    setSideMessage(null);
    if (item.id === 'home') { setHotelInfoOpen(false); setSideIndex(null); }
    else if (item.id === 'dining' || item.id === 'apps' || item.id === 'guide') { setHotelInfoOpen(false); openGuideAt(item.id === 'guide' ? 'all' : item.id); }
    else {
      try {
        const bridge = window.AndroidBridge;
        if (previewToken || !bridge?.isPilotBuild?.() || !bridge.getLaunchableApps || !bridge.launchApp) {
          setSideMessage('Доступно только в обновлённом пилотном приложении на телевизоре.');
          return;
        }
        const apps = parseLaunchableApps(bridge.getLaunchableApps());
        const kind = item.id === 'tv' ? 'tv' : 'video';
        const app = findPilotSystemApp(kind, apps);
        if (!app) {
          setSideMessage(kind === 'tv'
            ? 'Штатное приложение ТВ не найдено среди доступных для запуска.'
            : 'Штатная медиатека не найдена среди доступных для запуска.');
          return;
        }
        bridge.launchApp(app);
        setSideMessage(kind === 'tv' ? 'Открываем штатное ТВ…' : 'Открываем штатную медиатеку…');
      } catch {
        setSideMessage('Не удалось обратиться к приложениям телевизора.');
      }
    }
  }, [openGuideAt, previewToken, isDesignPreview]);
  useEffect(() => {
    if (!sideMessage) return;
    const timer = window.setTimeout(() => setSideMessage(null), 5000);
    return () => window.clearTimeout(timer);
  }, [sideMessage]);
  const [now, setNow] = useState(() => new Date());
  const [pixelShift, setPixelShift] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  // Images that failed to load (blocked CDN, missing file, offline): the gradient shows instead (AUD-032).
  const [failedImages, setFailedImages] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    if (!isDesignPreview) {
      const retry = () => setFailedImages(new Set());
      window.addEventListener('online', retry);
      return () => window.removeEventListener('online', retry);
    }
  }, [isDesignPreview]);
  const markImageFailed = useCallback((src: string) => {
    setFailedImages((prev) => (prev.has(src) ? prev : new Set(prev).add(src)));
  }, []);
  const [hdmiOverlayKey, setHdmiOverlayKey] = useState<number>(
    searchParams.get('wake') === '1' ? 1 : 0
  );

  // Clock tick every 5 seconds + gentle OLED burn-in pixel shift every 15 minutes
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 5000);
    const shift = setInterval(() => {
      setPixelShift((prev) => ({
        x: prev.x === 0 ? 2 : prev.x === 2 ? -2 : 0,
        y: prev.y === 0 ? 1 : prev.y === 1 ? -1 : 0,
      }));
    }, 15 * 60 * 1000);
    return () => {
      clearInterval(t);
      clearInterval(shift);
    };
  }, []);

  // Load initial data + subscribe to realtime SSE updates
  useEffect(() => {
    if (isDesignPreview) return;
    let active = true;
    const cached = previewToken ? null : getCachedTvPayload(roomId);
    if (cached) setPayload(cached);

    const devToken = previewToken ? null : getDeviceToken(roomId);
    if (!previewToken && !devToken) {
      // Device tokens are mandatory: an unpaired screen goes straight to pairing.
      clearCachedTvPayload(roomId);
      navigate('/pair', { replace: true });
      return;
    }

    fetchTvPayload(roomId, previewToken)
      .then((data) => {
        if (!active) return;
        setPayload(data);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        if (err instanceof TvAccessError && (err.status === 401 || err.status === 403)) {
          if (previewToken) {
            setError('Preview session expired. Close and reopen the preview.');
            return;
          }
          clearDeviceToken(roomId);
          clearCachedTvPayload(roomId);
          navigate('/pair', { replace: true });
          return;
        }
        if (!cached) setError(err.message || 'Unable to load room display');
      });

    // One-time ticket per connection; tokens stay in headers (AUD-033).
    const stream = openTicketedStream({
      ticketUrl: `/api/tv/${encodeURIComponent(roomId)}/stream-ticket`,
      ticketHeaders: () => tvAuthHeaders(roomId, previewToken),
      streamUrl: (ticket) =>
        `/api/tv/${encodeURIComponent(roomId)}/stream?platform=${encodeURIComponent(platform)}&ticket=${encodeURIComponent(ticket)}`,
      onOpen: () => setIsOnline(true),
      onDisconnect: () => setIsOnline(false),
      onAuthFailure: () => {
        if (!active) return;
        if (previewToken) {
          setError('Preview session expired. Close and reopen the preview.');
          return;
        }
        clearDeviceToken(roomId);
        clearCachedTvPayload(roomId);
        navigate('/pair', { replace: true });
      },
      setup: (es) => {
        es.addEventListener('update', (event) => {
          try {
            const next = JSON.parse((event as MessageEvent).data) as TvPayload;
            setPayload(next);
            if (!previewToken) setCachedTvPayload(roomId, next);
            setIsOnline(true);
            setError(null);
          } catch {
            // ignore parse errors
          }
        });

        es.addEventListener('wake', () => {
          setGuideOpen(false);
          setHdmiOverlayKey((k) => k + 1);
          sendTvEventApi(roomId, 'tv_wake', previewToken);
        });

        es.addEventListener('reload', () => {
          window.location.reload();
        });

        es.addEventListener('revoke', () => {
          if (previewToken) return;
          clearDeviceToken(roomId);
          clearCachedTvPayload(roomId);
          window.AndroidBridge?.clearPairedRoom?.();
          navigate('/pair', { replace: true });
        });
      },
    });

    return () => {
      active = false;
      stream.close();
    };
  }, [roomId, platform, previewToken, isDesignPreview]);

  // Heartbeat so the fleet view can tell a live screen from a dead one (AUD-030).
  useEffect(() => {
    if (isDesignPreview || previewToken) return;
    const beat = () => {
      const p = platform === 'mini-pc' || platform === 'browser' ? platform : 'smart-tv';
      void sendHeartbeatApi(roomId, { platform: p, appVersion: TV_APP_VERSION });
    };
    beat();
    const timer = setInterval(beat, 60_000);
    return () => clearInterval(timer);
  }, [roomId, platform, previewToken, isDesignPreview]);

  // Home/info navigation: Down opens the story; Up or Back returns to the home screen.
  useEffect(() => {
    if (isDesignPreview) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (guideOpen) return;
      const key = tvKey(e);
      if (e.repeat) { if (key) e.preventDefault(); return; }
      const action = homeScreenAction(key, hotelInfoOpen);
      if (action === 'home') {
        e.preventDefault(); setHotelInfoOpen(false); setSideIndex(null); return;
      }
      if (sideIndex !== null) {
        if (key === 'up' || key === 'down') {
          e.preventDefault();
          setSideIndex(Math.max(0, Math.min(SIDE_NAV.length - 1, sideIndex + (key === 'down' ? 1 : -1))));
        } else if (key === 'right' || key === 'back') {
          e.preventDefault(); setSideIndex(null); setSideMessage(null);
        } else if (key === 'ok') {
          e.preventDefault(); activateSide(sideIndex);
        }
      } else if (action === 'sidebar') {
        e.preventDefault(); setSideIndex(0);
      } else if (action === 'story') {
        e.preventDefault(); setHotelInfoOpen(true);
      } else if ((e.key || '').toLowerCase() === 'k') {
        setHdmiOverlayKey((k) => k + 1);
        sendTvEventApi(roomId, 'tv_wake', previewToken);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [guideOpen, hotelInfoOpen, sideIndex, activateSide, roomId, previewToken, isDesignPreview]);

  // Avoid leaving a guest on the story screen indefinitely.
  useEffect(() => {
    if (!hotelInfoOpen || isDesignPreview) return;
    let timer: number;
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { setHotelInfoOpen(false); setSideIndex(null); }, 120_000);
    };
    reset();
    window.addEventListener('keydown', reset);
    return () => { window.clearTimeout(timer); window.removeEventListener('keydown', reset); };
  }, [hotelInfoOpen, isDesignPreview]);

  // Stable identity so the guide's inactivity timer is not re-armed on every clock tick (AUD-025).
  const closeGuide = useCallback(() => setGuideOpen(false), []);

  const timeFormatted = useMemo(() => {
    const tz = payload?.property.timezone || 'Europe/Kaliningrad';
    try {
      const timeStr = new Intl.DateTimeFormat('ru-RU', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        timeZone: tz,
      }).format(now);
      const dateStr = new Intl.DateTimeFormat('ru-RU', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        timeZone: tz,
      })
        .format(now)
        .replace(',', '')
        .toUpperCase();
      return { timeStr, dateStr };
    } catch {
      return { timeStr: now.toLocaleTimeString(), dateStr: now.toDateString().toUpperCase() };
    }
  }, [now, payload?.property.timezone]);

  if (error && !payload) {
    return (
      <div className="flex h-screen w-screen flex-col items-center justify-center bg-neutral-950 p-8 text-center">
        <p className="text-xl font-semibold text-white">{error}</p>
        <Link
          to="/admin"
          className="mt-4 rounded-sm border border-[#d5b77e]/50 bg-[#d5b77e] px-5 py-2.5 text-sm font-semibold text-[#172019]"
        >
          Открыть панель управления
        </Link>
      </div>
    );
  }

  if (!payload) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-neutral-950">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/20 border-t-white" />
      </div>
    );
  }

  const { property, room, effectiveWifi, weather } = payload;
  const rawStay = room.stay;

  // DEF-006 Fix: Offline TVs must never continue displaying expired guest PII
  const todayInPropertyTz = new Intl.DateTimeFormat('en-CA', {
    timeZone: property.timezone || 'UTC',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  // Suppress guest data locally once the server-computed checkout deadline passes, whether or
  // not the server has pushed the change yet (offline TVs, AUD-021/024). Date-only fallback
  // for payloads cached by older builds.
  const deadlineMs = payload.checkoutDeadline ? Date.parse(payload.checkoutDeadline) : NaN;
  const isExpired = Number.isFinite(deadlineMs)
    ? now.getTime() >= deadlineMs
    : !isOnline && Boolean(rawStay?.checkOut) && todayInPropertyTz > rawStay!.checkOut;

  // Follow the server-computed mode timeline locally, so occasion start/end, override expiry and
  // checkout day take effect at the right instant even while offline (AUD-024/027).
  const timelineMode = effectiveTvMode(payload, now);
  const guestFacing = timelineMode === 'welcome' || timelineMode === 'occasion' || timelineMode === 'checkout';
  const stay = isExpired || !guestFacing ? null : rawStay;
  // A guest-facing mode without guest data (none was sent) falls back to the vacant screen.
  const resolvedMode = isExpired ? 'vacant' : guestFacing && !rawStay ? 'vacant' : timelineMode;
  const conciergePath = stay ? payload.conciergePath : null;

  if (resolvedMode === 'maintenance') {
    return (
      <div className="flex h-screen w-screen flex-col items-center justify-center bg-neutral-950 p-10 text-center text-white">
        <div className="max-w-xl rounded-sm border border-[#d5b77e]/40 bg-[#1c2a20] p-12 backdrop-blur-xl">
          <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-sm border border-[#d5b77e]/40 bg-white/10 text-xl font-bold">
            {property.logoText}
          </div>
          <p className="text-xs font-semibold uppercase tracking-[0.25em] text-amber-300">
            {property.name} · Номер {room.roomNumber}
          </p>
          <h1 className="mt-3 font-serif text-3xl font-semibold">Экран временно недоступен</h1>
          <p className="mt-2 text-sm text-white/70">
            Мы готовим экран номера. По вопросам обратитесь на ресепшен.
          </p>
        </div>
      </div>
    );
  }

  // Private media arrives as a short-lived signed URL from the server (AUD-033).
  const occasionImg = stay?.occasion?.imageUrl;

  // Choose left hero image based on resolvedMode
  const selectedHeroImage =
    resolvedMode === 'occasion' && occasionImg
      ? occasionImg
      : resolvedMode === 'checkout'
        ? property.defaultCheckoutImage
        : property.defaultWelcomeImage;

  const enhancedHero = tvBackground(selectedHeroImage);
  // If the optional enhanced file is missing, show the original instead of a blank background.
  const heroImage = failedImages.has(enhancedHero) ? selectedHeroImage : enhancedHero;

  const isPortraitHero = resolvedMode === 'occasion' && Boolean(stay?.occasion?.imageUrl);
  const hotelStory = property.guestGuide.find((item) => item.title.trim().toLocaleLowerCase('ru') === 'об отеле');
  const preferredLogo = property.logoUrl ? tvLogo(property.logoUrl) : '';
  const logoUrl = failedImages.has(preferredLogo) ? property.logoUrl : preferredLogo;
  const accent = property.accentColor || '#9f1239';
  const headingSize = homeSize(property.tvAppearance, 'heading-size');
  const textSize = homeSize(property.tvAppearance, 'text-size');
  const clockSize = homeSize(property.tvAppearance, 'clock-size');
  const buttonHeight = homeSize(property.tvAppearance, 'button-height');
  const buttonWidth = homeSize(property.tvAppearance, 'button-width');
  const wifiWidth = homeSize(property.tvAppearance, 'wifi-width');
  const logoWidth = homeSize(property.tvAppearance, 'logo-width');
  const logoHeight = homeSize(property.tvAppearance, 'logo-height');
  const storyHeading = homeSize(property.tvAppearance, 'story-heading-size');
  const storyText = homeSize(property.tvAppearance, 'story-text-size');

  return (
    <div
      data-font-theme={property.fontTheme || 'heritage'}
      data-font-display={tvDisplayFont(property.tvAppearance)}
      data-custom-display={displayFont ? 'true' : undefined}
      data-info-open={hotelInfoOpen ? 'true' : 'false'}
      className="usadba-tv relative h-screen w-screen overflow-hidden select-none text-stone-50"
      style={{
        background: '#172019',
        fontFamily: bodyFont ? `"${bodyFont}", ${tvBodyFont(property.tvAppearance)}` : tvBodyFont(property.tvAppearance),
        ...(displayFont ? { '--tv-custom-display-font': `"${displayFont}", ${tvDisplayFontFallback(property.tvAppearance, property.fontTheme)}` } : {}),
        transform: `translate3d(${pixelShift.x}px, ${pixelShift.y}px, 0)`,
      }}
    >
      <div data-testid="tv-hero" className="tv-home-scene absolute inset-0 overflow-hidden">
        {heroImage && !failedImages.has(heroImage) ? (
          <img
            key={heroImage}
            src={heroImage}
            alt=""
            data-testid="tv-hero-image"
            onError={() => markImageFailed(heroImage)}
            className={`h-full w-full object-cover animate-tv-fade ${isPortraitHero ? 'object-top' : 'object-center'}`}
          />
        ) : (
          <div
            data-testid="tv-hero-fallback"
            aria-hidden="true"
            className="h-full w-full"
            style={{ background: `linear-gradient(135deg, ${accent} 0%, #172019 100%)` }}
          />
        )}
        <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(12,20,15,.80)_0%,rgba(12,20,15,.65)_42%,rgba(12,20,15,.28)_72%,rgba(12,20,15,.56)_100%)]" />
        <div className="absolute inset-0 bg-[linear-gradient(0deg,rgba(9,15,11,.88)_0%,transparent_26%,rgba(9,15,11,.18)_100%)]" />
      </div>

      {hdmiOverlayKey > 0 && (
        <div key={hdmiOverlayKey} data-testid="tv-wake-notice" className="pointer-events-none absolute left-10 top-8 z-40 border border-[#c7a66e]/50 bg-[#172019]/85 px-5 py-3 animate-hdmi-banner">
          <p className="text-sm tracking-[.18em] text-[#e4c58d]">ЭКРАН ГОТОВ</p>
        </div>
      )}

      {property.tvAppearance?.ornamentStyle !== 'none' && <div aria-hidden="true" data-testid="home-corners" className="tv-home-scene pointer-events-none absolute inset-0 z-[1] text-[#d5b77e]/55">
        {(['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const).map(corner => {
          const settings = property.tvAppearance?.version === 1 ? property.tvAppearance.ornamentCorners?.[corner] : undefined;
          if (settings?.visible === false) return null;
          const valid = (n: unknown, min: number, max: number) => typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max ? n : undefined;
          const x = valid(settings?.x, 0, 15) ?? homeSize(property.tvAppearance, 'ornament-inset-x');
          const y = valid(settings?.y, 0, 15) ?? homeSize(property.tvAppearance, 'ornament-inset-y');
          const size = valid(settings?.width, 2, 20) ?? homeSize(property.tvAppearance, 'ornament-size');
          const style = {
            [corner.endsWith('left') ? 'left' : 'right']: x === undefined ? undefined : `${x}vw`,
            [corner.startsWith('top') ? 'top' : 'bottom']: y === undefined ? undefined : `${y}vh`,
            width: size === undefined ? undefined : `${size}vh`, height: size === undefined ? undefined : `${size}vh`,
          };
          const position = corner === 'top-left' ? 'left-[1.2vw] top-[1.5vh]' : corner === 'top-right' ? 'right-[1.2vw] top-[1.5vh] -scale-x-100' : corner === 'bottom-left' ? 'bottom-[1.5vh] left-[1.2vw] -scale-y-100' : 'bottom-[1.5vh] right-[1.2vw] rotate-180';
          const asset = property.tvAppearance?.ornamentImageId;
          const imageUrl = property.tvAppearance?.ornamentStyle === 'custom' && typeof asset === 'string' && /^med-[a-z0-9]+-[a-z0-9]{1,8}$/.test(asset) ? cachedOrnament ?? `/api/media/${asset}` : '';
          if (imageUrl && !failedImages.has(imageUrl)) return <img key={corner} alt="" aria-hidden="true" src={imageUrl} onError={() => markImageFailed(imageUrl)} style={style} className={`pointer-events-none absolute h-[8vh] w-[8vh] object-contain ${position}`} />;
          return <CornerOrnament key={corner} variant={property.tvAppearance?.ornamentStyle === 'simple' ? 'simple' : 'classic'} style={style} className={`absolute h-[8vh] w-[8vh] ${position}`} />;
        })}
      </div>}

      {resolvedMode !== 'checkout' && (!hotelInfoOpen || sideIndex !== null) && (
        <nav data-design-element="sidebar" style={homeOffsetStyle(property.tvAppearance, 'sidebar')} aria-label="Основные разделы" className="tv-side-nav absolute left-[0.6vw] top-1/2 z-20 flex -translate-y-1/2 flex-col gap-3">
          {SIDE_NAV.map((item, index) => {
            const Icon = item.icon;
            const focused = sideIndex === index;
            return (
              <button key={item.id} type="button" aria-label={item.label} title={item.label}
                aria-pressed={focused} data-testid={`side-nav-${item.id}`}
                onMouseEnter={() => setSideIndex(index)} onFocus={() => setSideIndex(index)}
                onClick={() => { setSideIndex(index); activateSide(index); }}
                style={{ ...(buttonHeight !== undefined ? { height: `${buttonHeight}vh` } : {}), ...(buttonWidth !== undefined ? { width: `${buttonWidth}vw` } : {}) }}
                className={`flex h-16 w-[4.8vw] min-w-[50px] items-center justify-center rounded-xl border transition ${focused ? 'border-[#d5b77e] bg-[#d5b77e]/25 text-[#f1d8a6]' : 'border-[#d5b77e]/35 bg-[#172019]/80 text-[#f4ecdf] hover:bg-[#d5b77e]/15'}`}>
                <Icon className="h-7 w-7" strokeWidth={1.5} />
                {focused && <span className="absolute left-full ml-2 whitespace-nowrap rounded-md border border-[#d5b77e]/50 bg-[#172019] px-3 py-2 text-sm font-semibold text-[#f4ecdf]">{item.label}</span>}
              </button>
            );
          })}
        </nav>
      )}
      {sideMessage && <div role="status" className="absolute left-[8vw] top-1/2 z-30 max-w-lg -translate-y-1/2 rounded-md border border-[#d5b77e]/50 bg-[#172019]/95 px-6 py-4 text-lg text-[#f4ecdf] shadow-xl">{sideMessage}</div>}

      <main className={`tv-home-scene tv-home-main relative z-10 flex h-full flex-col justify-between pl-[8vw] pr-[5.2vw] py-[4.2vh] transition-opacity duration-300 ${guideOpen ? 'opacity-70' : 'opacity-100'}`}>
        <header className="flex items-start justify-between">
          <div className="flex items-center gap-5">
            <div data-design-element="logo" style={{ ...homeOffsetStyle(property.tvAppearance, 'logo'), ...(logoWidth !== undefined ? { width: `${logoWidth}vw` } : {}), ...(logoHeight !== undefined ? { height: `${logoHeight}vh` } : {}) }} className="tv-home-logo grid h-[88px] w-[112px] shrink-0 place-items-center">
              {logoUrl && !failedImages.has(logoUrl) ? (
                <img data-testid="tv-property-logo" src={logoUrl} alt={property.name} onError={() => markImageFailed(logoUrl)} className="block h-full w-full object-contain" />
              ) : <span className="font-serif text-2xl text-[#f4ecdf]">{property.logoText}</span>}
            </div>
            <div>
              <p className="text-xs uppercase tracking-[.25em] text-[#d5b77e]">{property.subtitle}</p>
              <p className="mt-1 text-sm tracking-[.12em] text-stone-200/85">{property.locationLabel}</p>
            </div>
          </div>
          <div data-design-element="clock" style={homeOffsetStyle(property.tvAppearance, 'clock')} className="text-right text-stone-100/90">
            <div style={clockSize === undefined ? undefined : { fontSize: `${clockSize}px` }} className="font-serif text-4xl leading-none tracking-wide lg:text-5xl">{timeFormatted.timeStr}</div>
            <div className="mt-2 text-base font-medium uppercase tracking-[.16em] lg:text-lg">{timeFormatted.dateStr}</div>
            {property.showWeather !== false && <WeatherCard weather={weather} compact />}
          </div>
        </header>

        <section className="tv-home-content grid min-h-0 flex-1 grid-cols-12 items-center gap-[4vw] py-5">
          <div className={`${property.showWifi !== false ? 'col-span-7' : 'col-span-12'} max-w-5xl self-center`}>
            <div className="text-[#d5b77e]">
              <Flourish className="mx-auto mb-3 h-5 w-32" />
              <p className="text-xs uppercase tracking-[.29em]">Загородный отель · {property.locationLabel}</p>
            </div>
            {resolvedMode === 'checkout' && stay ? (
              <div key="checkout" className="animate-tv-fade">
                <h1 data-design-element="heading" style={{ ...homeOffsetStyle(property.tvAppearance, 'heading'), ...(headingSize === undefined ? {} : { fontSize: `${headingSize}px` }) }} className="mt-7 max-w-4xl font-serif text-5xl font-normal leading-[1.04] tracking-tight text-[#f4ecdf] lg:text-7xl">
                  До встречи, {stay.guestName}
                </h1>
                <p data-design-element="text" style={{ ...homeOffsetStyle(property.tvAppearance, 'text'), ...(textSize === undefined ? {} : { fontSize: `${textSize}px` }) }} className="mt-5 max-w-3xl font-serif text-2xl italic leading-relaxed text-[#e2d3b9]">
                  Выезд сегодня до {stay.checkoutTime || property.defaultCheckoutTime}
                </p>
                <p className="mt-5 max-w-2xl text-lg leading-relaxed text-stone-100/85">{property.farewellMessage}</p>
                <ol className="mt-7 space-y-3 text-base text-stone-100/90">
                  {property.checkoutChecklist.map((step, idx) => <li key={idx} className="flex items-start gap-3"><span className="font-serif text-[#d5b77e]">{String(idx + 1).padStart(2, '0')}</span>{step}</li>)}
                </ol>
              </div>
            ) : (
              <div key={resolvedMode} className="animate-tv-fade">
                <h1 data-design-element="heading" style={{ ...homeOffsetStyle(property.tvAppearance, 'heading'), ...(headingSize === undefined ? {} : { fontSize: `${headingSize}px` }) }} className="mt-7 max-w-4xl font-serif text-5xl font-normal leading-[1.04] tracking-tight text-[#f4ecdf] lg:text-7xl">
                  {resolvedMode === 'occasion' && stay?.occasion?.headline
                    ? stay.occasion.headline
                    : resolvedMode === 'welcome' && stay?.guestName
                      ? `Добро пожаловать, ${stay.guestName}`
                      : `Добро пожаловать в «${property.name}»`}
                </h1>
                <p data-design-element="text" style={{ ...homeOffsetStyle(property.tvAppearance, 'text'), ...(textSize === undefined ? {} : { fontSize: `${textSize}px` }) }} className="mt-5 max-w-3xl font-serif text-xl italic leading-relaxed text-[#e2d3b9] lg:text-2xl">
                  {resolvedMode === 'occasion' && stay?.occasion?.message
                    ? stay.occasion.message
                    : (resolvedMode !== 'vacant' && stay?.customWelcomeNote) || property.defaultWelcomeNote}
                </p>
                {stay && resolvedMode !== 'vacant' && (
                  <div className="mt-6 flex flex-wrap gap-x-8 gap-y-2 border-y border-[#d5b77e]/35 py-4 text-sm text-stone-100/85">
                    <span><span className="text-[#d5b77e]">Проживание</span> · {formatShortDate(stay.checkIn)} — {formatShortDate(stay.checkOut)} · {calcNights(stay.checkIn, stay.checkOut)} ноч.</span>
                    <span><span className="text-[#d5b77e]">Выезд</span> · {formatShortDate(stay.checkOut)}, {stay.checkoutTime || property.defaultCheckoutTime}</span>
                  </div>
                )}

              </div>
            )}
          </div>

          {property.showWifi !== false && <aside data-design-element="wifi" style={{ ...homeOffsetStyle(property.tvAppearance, 'wifi'), ...(wifiWidth === undefined ? {} : { width: `${wifiWidth}%` }) }} className="col-span-5 flex max-h-[70vh] flex-col justify-center">
            <WifiQrCard ssid={effectiveWifi.ssid} password={effectiveWifi.password} security={effectiveWifi.security} hidden={effectiveWifi.hidden} />
          </aside>}
        </section>

        {resolvedMode !== 'checkout' && (
          <button type="button" aria-label="Узнать об отеле" data-testid="tv-about-arrow"
            onClick={() => { setSideIndex(null); setHotelInfoOpen(true); }}
            className="tv-about-arrow mx-auto grid h-10 w-14 place-items-center text-[#e9d2a3] outline-none">
            <ChevronDown className="h-9 w-9" strokeWidth={1.5} />
          </button>
        )}
      </main>

      {!guideOpen && !hotelInfoOpen && payload?.designerScenes?.home && <div className="pointer-events-none absolute inset-0 z-[15]"><DesignerSceneLayer input={payload.designerScenes.home} loadFont={sceneFontLoader} imageUrls={sceneImages} /></div>}

      <section data-testid="tv-hotel-story" aria-hidden={!hotelInfoOpen}
        className={`tv-hotel-story absolute inset-0 z-10 overflow-auto bg-[#102016] text-[#f4ecdf] ${hotelInfoOpen ? 'is-open' : ''}`}>
        <div className="absolute inset-0 overflow-hidden" aria-hidden="true">
          {heroImage && <img src={heroImage} alt="" className="h-full w-full object-cover opacity-20" />}
          <div className="absolute inset-0 bg-[#102016]/75" />
        </div>
        <div className="relative flex min-h-full flex-col items-center justify-center px-[12vw] py-[8vh] text-center">
          <p className="text-sm font-semibold uppercase tracking-[.25em] text-[#d5b77e]">{property.name} · {property.locationLabel}</p>
          <Flourish className="mx-auto my-5 h-5 w-32 text-[#d5b77e]" />
          <h2 data-design-element="storyHeading" style={{ ...homeOffsetStyle(property.tvAppearance, 'storyHeading'), ...(storyHeading === undefined ? {} : { fontSize: `${storyHeading}px` }) }} className="font-serif text-4xl font-normal text-[#fff9ed] lg:text-6xl">Об отеле</h2>
          {hotelStory?.highlight && <p className="mt-4 text-lg text-[#e6c996]">{hotelStory.highlight}</p>}
          <p data-design-element="storyText" style={{ ...homeOffsetStyle(property.tvAppearance, 'storyText'), ...(storyText === undefined ? {} : { fontSize: `${storyText}px` }) }} className="mt-6 max-w-4xl whitespace-pre-line font-serif text-xl leading-relaxed text-[#f4ecdf]/90 lg:text-2xl">{hotelStory?.description || property.defaultWelcomeNote}</p>
          <p className="mt-8 text-sm tracking-wide text-[#e5d6ba]/75">▲ или Back — на главный экран</p>
        </div>
        {hotelInfoOpen && !guideOpen && payload?.designerScenes?.story && <div className="pointer-events-none absolute inset-0 z-10"><DesignerSceneLayer input={payload.designerScenes.story} loadFont={sceneFontLoader} imageUrls={sceneImages} /></div>}
      </section>

      <GuestGuideModal designPreview={isDesignPreview && (designPreviewScreen === 'guide' || designPreviewScreen === 'guide-detail' || designPreviewScreen === 'apps') ? designPreviewScreen : undefined} open={guideOpen} onClose={closeGuide} property={property} effectiveWifi={effectiveWifi} roomId={room.id} conciergePath={conciergePath} initialTab={guideInitialTab} inactivityTimeoutMs={(property.guideInactivitySeconds || 120) * 1000} scenes={payload?.designerScenes} loadSceneFont={sceneFontLoader} sceneImages={sceneImages} />
    </div>
  );
}
