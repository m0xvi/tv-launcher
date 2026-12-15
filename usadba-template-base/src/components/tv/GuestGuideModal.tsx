import { useEffect, useRef, useState } from 'react';
import { tvKey } from '../../lib/tvKeys';
import {
  BedDouble,
  Cast,
  Compass,
  Smartphone,
  Sparkles,
  Tv,
  Utensils,
  X,
  MapPin,
  Wifi,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import type { Property, TvPayload } from '../../../server/types';
import { WifiQrCard } from './WifiQrCard';
import { CornerOrnament } from './Ornament';

declare global {
  interface Window {
    AndroidBridge?: {
      launchApp?: (packageName: string) => void;
      clearPairedRoom?: () => void;
    };
  }
}

interface GuestGuideModalProps {
  open: boolean;
  onClose: () => void;
  property: Property;
  effectiveWifi: TvPayload['effectiveWifi'];
  roomId: string;
  /** Server-issued concierge path for the active stay (absent when no guest is shown). */
  conciergePath?: string | null;
  inactivityTimeoutMs?: number;
  initialTab?: 'all' | 'room' | 'dining' | 'services' | 'apps' | 'local' | 'wifi';
}

const CATEGORY_RU: Record<string, string> = {
  room: 'В номере',
  dining: 'Ресторан',
  services: 'Услуги',
  local: 'Места рядом',
  apps: 'Приложения',
};

const TABS = [
  { id: 'all', label: 'Всё об отеле', icon: Sparkles },
  { id: 'room', label: 'В номере', icon: BedDouble },
  { id: 'dining', label: 'Ресторан', icon: Utensils },
  { id: 'services', label: 'Услуги', icon: Compass },
  { id: 'local', label: 'Места', icon: MapPin },
  { id: 'wifi', label: 'Wi-Fi', icon: Wifi },
  { id: 'apps', label: 'Приложения и трансляция', icon: Tv },
] as const;

type TabId = (typeof TABS)[number]['id'];

/** Grid columns at TV resolution; used for ▲/▼ row navigation. */
const GUIDE_COLUMNS = 2;
const APP_COLUMNS = 2;

const STREAMING_APPS = [
  {
    name: 'Netflix',
    icon: '/icons/netflix.svg',
    subtitle: 'Фильмы и сериалы',
    androidPackage: 'com.netflix.ninja',
  },
  {
    name: 'YouTube',
    icon: '/icons/youtube.svg',
    subtitle: 'Музыка, новости и видео',
    androidPackage: 'com.google.android.youtube.tv',
  },
  {
    name: 'Prime Video',
    icon: '',
    subtitle: 'Фильмы и премьеры',
    androidPackage: 'com.amazon.amazonvideo.livingroom',
  },
  {
    name: 'Трансляция',
    icon: '',
    subtitle: 'Трансляция с телефона',
    androidPackage: '',
  },
];

export function GuestGuideModal({
  open,
  onClose,
  property,
  effectiveWifi,
  roomId: _roomId,
  conciergePath,
  inactivityTimeoutMs = 120_000,
  initialTab = 'all',
}: GuestGuideModalProps) {
  const [present, setPresent] = useState(open);
  const [activeTabIdx, setActiveTabIdx] = useState(0);
  const [focusZone, setFocusZone] = useState<'tabs' | 'items'>('tabs');
  const [focusedItemIdx, setFocusedItemIdx] = useState(0);
  const [launchFeedback, setLaunchFeedback] = useState<string | null>(null);
  /** Index (in the current tab) of the guide card opened with OK/Enter, or null. */
  const [detailIdx, setDetailIdx] = useState<number | null>(null);
  const inactivityRef = useRef<number | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);
  const itemRefs = useRef<Array<HTMLElement | null>>([]);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // Keep the dialog mounted long enough to animate its return to the home screen.
  useEffect(() => {
    if (open) {
      setPresent(true);
      return;
    }
    const timer = window.setTimeout(() => setPresent(false), 360);
    return () => window.clearTimeout(timer);
  }, [open]);

  const activeTab: TabId = TABS[activeTabIdx].id;
  useEffect(() => {
    if (!open) return;
    const idx = TABS.findIndex((tab) => tab.id === initialTab);
    if (idx >= 0) {
      setActiveTabIdx(idx);
      setFocusZone('tabs');
      setFocusedItemIdx(0);
      // The home screen's “Об отеле” entry opens the hotel story directly.
      const hotelIndex = initialTab === 'local'
        ? property.guestGuide.filter((item) => item.category === 'local').findIndex((item) => item.title.trim().toLocaleLowerCase('ru') === 'об отеле')
        : -1;
      setDetailIdx(hotelIndex >= 0 ? hotelIndex : null);
    }
  }, [open, initialTab, property.guestGuide]);

  const filteredItems =
    activeTab === 'all'
      ? property.guestGuide
      : property.guestGuide.filter(
          (g) => g.category === activeTab || (activeTab === 'services' && g.category === 'local')
        );

  const itemCount = activeTab === 'apps' ? STREAMING_APPS.length : filteredItems.length;

  const conciergeUrl = conciergePath ? `${window.location.origin}${conciergePath}` : '';

  const columns = activeTab === 'apps' ? APP_COLUMNS : GUIDE_COLUMNS;
  const detailItem = detailIdx !== null && activeTab !== 'apps' ? filteredItems[detailIdx] ?? null : null;

  function showFeedback(message: string, ms: number) {
    if (feedbackTimerRef.current) window.clearTimeout(feedbackTimerRef.current);
    setLaunchFeedback(message);
    feedbackTimerRef.current = window.setTimeout(() => setLaunchFeedback(null), ms);
  }

  /**
   * AUD-037: apps launch only through the native Android TV bridge. The kiosk never
   * opens a browser tab/window (that would leave the kiosk on a Mini PC); without the
   * bridge the guest is told how to cast instead.
   */
  function activateStreamingApp(app: (typeof STREAMING_APPS)[number]) {
    if (app.androidPackage && window.AndroidBridge?.launchApp) {
      window.AndroidBridge.launchApp(app.androidPackage);
      showFeedback(`Запуск ${app.name}...`, 2500);
      return;
    }
    if (app.androidPackage) {
      showFeedback(
        `${app.name} недоступен на этом экране. Подключите телефон к Wi-Fi и используйте Cast или AirPlay.`,
        5000
      );
    } else {
      showFeedback('Подключите телефон к Wi-Fi и используйте Cast или AirPlay.', 3500);
    }
  }

  useEffect(
    () => () => {
      if (feedbackTimerRef.current) window.clearTimeout(feedbackTimerRef.current);
    },
    []
  );

  // Keep the active tab visible without scrolling the whole TV screen.
  useEffect(() => {
    const bar = tabsRef.current;
    const tab = tabRefs.current[activeTabIdx];
    if (!open || !bar || !tab) return;
    const left = tab.offsetLeft - bar.offsetLeft;
    if (left < bar.scrollLeft) bar.scrollLeft = left;
    else if (left + tab.offsetWidth > bar.scrollLeft + bar.clientWidth)
      bar.scrollLeft = left + tab.offsetWidth - bar.clientWidth;
  }, [open, activeTabIdx]);

  // Keep the focused card visible inside the scrollable grid.
  useEffect(() => {
    if (focusZone !== 'items') return;
    itemRefs.current[focusedItemIdx]?.scrollIntoView?.({ block: 'nearest' });
  }, [focusZone, focusedItemIdx, activeTabIdx]);

  // Configurable inactivity auto-return timer (returns to main TV display)
  useEffect(() => {
    if (!open) return;

    const resetInactivity = () => {
      if (inactivityRef.current) window.clearTimeout(inactivityRef.current);
      inactivityRef.current = window.setTimeout(() => {
        onClose();
      }, inactivityTimeoutMs);
    };

    resetInactivity();
    window.addEventListener('keydown', resetInactivity);
    window.addEventListener('mousemove', resetInactivity);
    return () => {
      if (inactivityRef.current) window.clearTimeout(inactivityRef.current);
      window.removeEventListener('keydown', resetInactivity);
      window.removeEventListener('mousemove', resetInactivity);
    };
  }, [open, onClose, inactivityTimeoutMs]);

  // Full D-Pad remote navigation (Arrow keys, Enter/OK, Escape/Back)
  useEffect(() => {
    if (!open) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const k = tvKey(e);
      // An open card detail is the innermost layer: Back/OK/▲ return to the grid first.
      if (detailIdx !== null) {
        if (k === 'down') {
          e.preventDefault();
          contentRef.current?.scrollBy(0, 120);
        } else if (k === 'up' && contentRef.current && contentRef.current.scrollTop > 0) {
          e.preventDefault();
          contentRef.current.scrollBy(0, -120);
        } else if (k === 'back' || k === 'ok' || k === 'up') {
          e.preventDefault();
          setDetailIdx(null);
        } else if (k === 'right' && itemCount > 0) {
          e.preventDefault();
          const next = (detailIdx + 1) % itemCount;
          setDetailIdx(next);
          setFocusedItemIdx(next);
        } else if (k === 'left' && itemCount > 0) {
          e.preventDefault();
          const prev = (detailIdx - 1 + itemCount) % itemCount;
          setDetailIdx(prev);
          setFocusedItemIdx(prev);
        }
        return;
      }

      if (k === 'back') {
        e.preventDefault();
        onClose();
        return;
      }

      if (focusZone === 'tabs') {
        if (k === 'right') {
          e.preventDefault();
          setActiveTabIdx((prev) => (prev + 1) % TABS.length);
          setFocusedItemIdx(0);
        } else if (k === 'left') {
          e.preventDefault();
          setActiveTabIdx((prev) => (prev - 1 + TABS.length) % TABS.length);
          setFocusedItemIdx(0);
        } else if (k === 'down' && itemCount > 0) {
          e.preventDefault();
          setFocusZone('items');
          setFocusedItemIdx(0);
        } else if (k === 'up') {
          e.preventDefault();
          onClose();
        }
      } else {
        // Navigating inside cards / apps grid
        if (k === 'right' && itemCount > 0) {
          e.preventDefault();
          setFocusedItemIdx((prev) => (prev + 1) % itemCount);
        } else if (k === 'left' && itemCount > 0) {
          e.preventDefault();
          setFocusedItemIdx((prev) => (prev - 1 + itemCount) % itemCount);
        } else if (k === 'down') {
          e.preventDefault();
          if (focusedItemIdx + columns < itemCount) setFocusedItemIdx(focusedItemIdx + columns);
        } else if (k === 'up') {
          e.preventDefault();
          if (focusedItemIdx - columns >= 0) setFocusedItemIdx(focusedItemIdx - columns);
          else setFocusZone('tabs');
        } else if (k === 'ok') {
          e.preventDefault();
          if (activeTab === 'apps') {
            if (STREAMING_APPS[focusedItemIdx]) activateStreamingApp(STREAMING_APPS[focusedItemIdx]);
          } else if (filteredItems[focusedItemIdx]) {
            setDetailIdx(focusedItemIdx);
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, focusZone, itemCount, activeTab, focusedItemIdx, detailIdx, columns, filteredItems]);

  if (!present && !open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Гид по отелю"
      className={`fixed inset-0 z-50 flex items-center justify-center bg-[#080e0a]/85 p-[3vw] ${open ? 'tv-overlay-enter' : 'tv-overlay-exit pointer-events-none'}`}
      onClick={onClose}
    >
      <div
        className={`tv-guide-panel relative flex h-full max-h-full w-full max-w-[1600px] flex-col overflow-hidden rounded-lg border border-[#d5b77e]/45 bg-[#101b14] px-8 py-6 shadow-2xl md:px-14 md:py-10 ${open ? 'tv-panel-enter' : 'tv-panel-exit'}`}
        onClick={(e) => e.stopPropagation()}
      >
        <CornerOrnament className="absolute right-2 top-2 h-16 w-16 -scale-x-100 text-[#d5b77e]/45" />
        <CornerOrnament className="absolute bottom-2 left-2 h-16 w-16 -scale-y-100 text-[#d5b77e]/45" />
        <div className="tv-guide-header relative isolate flex min-h-[112px] shrink-0 items-center justify-between gap-4 overflow-hidden bg-[#19291c] px-6 py-5 md:px-8">
          {property.defaultWelcomeImage && <img src={property.defaultWelcomeImage} alt="" className="absolute inset-0 -z-20 h-full w-full object-cover object-center opacity-30" />}
          <div aria-hidden="true" className="absolute inset-0 -z-10 bg-gradient-to-r from-[#142117]/95 via-[#142117]/85 to-[#142117]/65" />
          <div>
            <p className="text-sm font-semibold uppercase tracking-[0.2em] text-[#d5b77e]">
              {property.name} · Гид по отелю
            </p>
            <h2 className="mt-1 font-serif text-3xl font-normal text-[#f4ecdf] md:text-4xl">
              Всё для комфортного отдыха
            </h2>
          </div>
          <button
            onClick={onClose}
            className="flex shrink-0 items-center gap-2 rounded-md border border-[#d5b77e]/45 bg-[#142117]/80 px-5 py-3 text-base font-medium text-[#f4ecdf] transition hover:bg-[#d5b77e]/20"
          >
            <span>▲ или Back — вернуться</span>
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* D-Pad Tab Bar with Visible Focus Rings */}
        <div ref={tabsRef} className="tv-guide-tabs mt-4 flex shrink-0 items-center gap-2 overflow-x-auto no-scrollbar">
          {TABS.map((tab, idx) => {
            const Icon = tab.icon;
            const isSelected = idx === activeTabIdx;
            const isFocused = focusZone === 'tabs' && isSelected;
            return (
              <button
                key={tab.id}
                ref={(el) => { tabRefs.current[idx] = el; }}
                onClick={() => {
                  setActiveTabIdx(idx);
                  setDetailIdx(null);
                  setFocusZone('tabs');
                  setFocusedItemIdx(0);
                }}
                className={`flex shrink-0 items-center gap-2 min-h-[52px] rounded-md px-5 py-3 text-base font-semibold transition outline-none ${
                  isSelected
                    ? 'bg-[#dfc897] text-[#172019] shadow-lg'
                    : 'border border-[#d5b77e]/25 bg-[#26382b] text-[#f4ecdf]/90 hover:bg-[#354b38]'
                } ${isFocused ? 'ring-2 ring-[#ead6a9] ring-offset-2 ring-offset-[#121d16]' : ''}`}
              >
                <Icon className="h-5 w-5" />
                {tab.label}
              </button>
            );
          })}
        </div>
        <p className="tv-guide-hint mt-2 text-right text-sm text-[#e5d6ba]/70">
          {detailItem ? '▲ ▼ Прокрутка · ◀ ▶ Другие карточки · Back — возврат' : '◀ ▶ Разделы · ▼ Выбрать · OK — открыть · Back — закрыть'}
        </p>

        {launchFeedback && (
          <div
            data-testid="guide-launch-feedback"
            role="status"
            className="mt-4 rounded-md border border-amber-400/35 bg-amber-400/15 px-4 py-2 text-xs font-medium text-amber-200"
          >
            {launchFeedback}
          </div>
        )}

        {/* Content Grid */}
        <div ref={contentRef} className="tv-guide-content mt-5 min-h-0 flex-1 overflow-y-auto no-scrollbar p-1">
          {detailItem ? (
            <div
              data-testid="guide-detail"
              role="region"
              aria-label={detailItem.title}
              className="overflow-hidden rounded-md border border-[#d5b77e]/45 bg-[#1b2a1e]"
            >
              {detailItem.title.trim().toLocaleLowerCase('ru') === 'об отеле' && property.defaultWelcomeImage && (
                <div className="relative h-[28vh] min-h-[180px] overflow-hidden md:h-[34vh]">
                  <img src={property.defaultWelcomeImage} alt="" className="h-full w-full object-cover" />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#1b2a1e] via-[#1b2a1e]/10 to-transparent" />
                  <div className="absolute bottom-0 left-0 p-6 md:px-10">
                    <p className="text-sm font-semibold uppercase tracking-[0.2em] text-[#e0c997]">{property.name} · добро пожаловать</p>
                    <h3 className="mt-2 font-serif text-4xl font-semibold text-[#fff9ed] md:text-5xl">{detailItem.title}</h3>
                  </div>
                </div>
              )}
              <div className="p-6 md:px-10 md:pb-8">
                {!(detailItem.title.trim().toLocaleLowerCase('ru') === 'об отеле' && property.defaultWelcomeImage) && (
                  <h3 className="font-serif text-4xl font-semibold text-[#fff9ed]">{detailItem.title}</h3>
                )}
                {detailItem.highlight && (
                  <p className="mt-3 text-lg font-medium text-[#e0c997]">{detailItem.highlight}</p>
                )}
                <p className="mt-4 max-w-5xl whitespace-pre-line text-lg leading-relaxed text-[#f4ecdf]/90 md:text-xl">
                  {detailItem.description}
                </p>
                <div className="mt-6 flex flex-wrap items-center justify-between gap-4">
                  <button type="button" onClick={() => setDetailIdx(null)} className="min-h-[52px] rounded-md border border-[#d5b77e]/50 bg-[#d5b77e]/10 px-6 py-3 text-base font-semibold text-[#f4ecdf] hover:bg-[#d5b77e]/20">
                    Вернуться к гиду
                  </button>
                  <span className="text-base text-[#e5d6ba]/70">{(detailIdx ?? 0) + 1} / {itemCount}</span>
                </div>
              </div>
            </div>
          ) : activeTab === 'wifi' ? (
            <div className="mx-auto max-w-md" data-testid="guest-guide-wifi">
              <WifiQrCard {...effectiveWifi} />
            </div>
          ) : activeTab === 'apps' ? (
            <div className="grid grid-cols-2 gap-4">
              {STREAMING_APPS.map((app, idx) => {
                const isFocused = focusZone === 'items' && focusedItemIdx === idx;
                return (
                  <button
                    type="button"
                    key={app.name}
                    ref={(el) => {
                      itemRefs.current[idx] = el;
                    }}
                    data-testid={`guide-app-${idx}`}
                    data-focused={isFocused ? 'true' : undefined}
                    onClick={() => {
                      setFocusZone('items');
                      setFocusedItemIdx(idx);
                      activateStreamingApp(app);
                    }}
                    className={`group flex flex-col justify-between rounded-md border bg-[#243528] text-left min-h-[180px] p-6 transition outline-none ${
                      isFocused
                        ? 'scale-[1.03] border-amber-300 ring-2 ring-[#ead6a9] ring-offset-2 ring-offset-[#121d16]'
                        : 'border-white/15 hover:scale-[1.02] hover:border-white/40'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between">
                      {app.icon ? (
                        <img src={app.icon} alt="" className="h-10 w-10 object-contain invert" />
                      ) : app.name === 'Трансляция' ? (
                        <Cast className="h-10 w-10 text-[#e9d2a3]" />
                      ) : (
                        <span aria-hidden="true" className="font-serif text-2xl italic text-[#f4ecdf]">prime video</span>
                      )}
                      {isFocused && <span className="text-xs font-medium text-[#e9d2a3]">Нажмите OK</span>}
                    </div>
                    <div className="mt-6">
                      <h3 className="text-lg font-bold text-white">{app.name}</h3>
                      <p className="mt-0.5 text-base text-white/75">{app.subtitle}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className={`grid grid-cols-2 gap-4 ${conciergeUrl ? 'lg:col-span-9' : 'lg:col-span-12'}`}>
                {filteredItems.map((item, idx) => {
                  const isFocused = focusZone === 'items' && focusedItemIdx === idx;
                  return (
                    <div
                      key={item.id}
                      ref={(el) => {
                        itemRefs.current[idx] = el;
                      }}
                      data-testid={`guide-card-${idx}`}
                      data-focused={isFocused ? 'true' : undefined}
                      onClick={() => {
                        setFocusZone('items');
                        setFocusedItemIdx(idx);
                        setDetailIdx(idx);
                      }}
                      className={`relative flex min-h-[160px] flex-col justify-between overflow-hidden rounded-md border p-6 transition ${
                        isFocused
                          ? 'border-[#e0c997] bg-[#354a36] ring-2 ring-[#ead6a9] ring-offset-2 ring-offset-[#121d16]'
                          : 'border-[#d5b77e]/25 bg-gradient-to-br from-[#263a29] to-[#192a1d]'
                      }`}
                    >
                      <div className="relative pr-8">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold uppercase tracking-[.18em] text-[#d5b77e]">
                            {CATEGORY_RU[item.category] || item.category}
                          </span>
                          {item.highlight && (
                            <span className="text-xs font-medium text-white/60">
                              {item.highlight}
                            </span>
                          )}
                        </div>
                        <h3 className="mt-3 font-serif text-2xl font-normal text-[#f4ecdf]">{item.title}</h3>
                        <p className="mt-2 line-clamp-3 text-base leading-relaxed text-[#f4ecdf]/80">
                          {item.description}
                        </p>
                      </div>
                      {isFocused && (
                        <p className="mt-3 text-sm font-semibold tracking-wide text-[#e9d2a3]">
                          Нажмите OK для подробностей
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Scannable Tokenized Mobile Concierge QR Card */}
              {conciergeUrl && <div className="relative flex flex-col items-center justify-center rounded-md border border-[#d5b77e]/30 bg-[#1c2d20] p-6 text-center lg:col-span-3">
                <div className="flex items-center gap-2 text-lg font-semibold text-[#e9d2a3]">
                  <Smartphone className="h-4 w-4" />
                  <span>Услуги отеля</span>
                </div>
                <p className="mt-2 text-sm text-[#f4ecdf]/75">
                  Отсканируйте QR-код, чтобы заказать услуги
                </p>
                <div className="my-4 rounded-md bg-white p-3 shadow-lg">
                  <QRCodeSVG value={conciergeUrl} size={136} level="M" />
                </div>
                <p className="text-sm text-[#f4ecdf]/60">Персональный QR-код гостя</p>
              </div>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
