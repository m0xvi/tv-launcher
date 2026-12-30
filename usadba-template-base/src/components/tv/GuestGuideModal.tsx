import { homeOffsetStyle } from '../../lib/tvAppearancePosition';
import { homeSize } from '../../lib/tvAppearanceControls';
import { tvBackground } from '../../lib/tvBackground';
import { useEffect, useRef, useState } from 'react';
import { tvKey } from '../../lib/tvKeys';
import { moveGrid } from '../../lib/tvGrid';
import { customGuideLevel } from '../../lib/customGuide';
import { parseLaunchableApps, guestEntertainmentApps, type LaunchableApp } from '../../lib/tvApps';
import {
  BedDouble,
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
import type { CustomGuideNode, Property, TvPayload } from '../../../server/types';
import { WifiQrCard } from './WifiQrCard';
import { CornerOrnament } from './Ornament';
import { DesignerSceneLayer } from './DesignerSceneLayer';

declare global {
  interface Window {
    AndroidBridge?: {
      hasBundledFrontend?: () => boolean;
      launchApp?: (packageName: string) => void;
      isPilotBuild?: () => boolean;
      getLaunchableApps?: () => string;
      requestLaunchableApps?: () => void;
      clearPairedRoom?: () => void;
    };
  }
}

interface GuestGuideModalProps {
  open: boolean;
  /** Static sample only: no native bridge, app launch, key handlers or inactivity timer. */
  designPreview?: 'guide' | 'guide-detail' | 'apps';
  onClose: () => void;
  property: Property;
  effectiveWifi: TvPayload['effectiveWifi'];
  roomId: string;
  /** Server-issued concierge path for the active stay (absent when no guest is shown). */
  conciergePath?: string | null;
  inactivityTimeoutMs?: number;
  initialTab?: 'all' | 'room' | 'dining' | 'services' | 'apps' | 'local' | 'wifi';
  scenes?: TvPayload['designerScenes'];
  loadSceneFont?: (id: string, signal: AbortSignal) => Promise<ArrayBuffer | null>;
  sceneImages?: Readonly<Record<string, string>>;
}

const CATEGORY_RU: Record<string, string> = {
  room: 'В номере',
  dining: 'Ресторан',
  services: 'Услуги',
  local: 'Места рядом',
  apps: 'Приложения',
};

const TABS = [
  { id: 'all', label: 'Отель', icon: Sparkles },
  { id: 'room', label: 'Номер', icon: BedDouble },
  { id: 'dining', label: 'Ресторан', icon: Utensils },
  { id: 'services', label: 'Услуги', icon: Compass },
  { id: 'local', label: 'Места', icon: MapPin },
  { id: 'wifi', label: 'Wi-Fi', icon: Wifi },
  { id: 'apps', label: 'Приложения', icon: Tv },
  { id: 'custom', label: 'Разделы', icon: Sparkles },
] as const;

type TabId = (typeof TABS)[number]['id'];

/** Grid columns at TV resolution; used for ▲/▼ row navigation. */
const GUIDE_COLUMNS = 2;
const APP_COLUMNS = 4;
const APP_PAGE_SIZE = 8;
const GUIDE_PAGE_SIZE = 4;


export function GuestGuideModal({
  open,
  designPreview,
  onClose,
  property,
  effectiveWifi,
  roomId: _roomId,
  conciergePath,
  inactivityTimeoutMs = 120_000,
  initialTab = 'all',
  scenes,
  loadSceneFont,
  sceneImages,
}: GuestGuideModalProps) {
  const guideHeadingSize = homeSize(property.tvAppearance, 'guide-heading-size');
  const guideTabSize = homeSize(property.tvAppearance, 'guide-tab-size');
  const guideCardTitleSize = homeSize(property.tvAppearance, 'guide-card-title-size');
  const guideCardTextSize = homeSize(property.tvAppearance, 'guide-card-text-size');
  const guideDetailHeadingSize = homeSize(property.tvAppearance, 'guide-detail-heading-size');
  const guideDetailTextSize = homeSize(property.tvAppearance, 'guide-detail-text-size');
  const guideAppsTextSize = homeSize(property.tvAppearance, 'guide-apps-text-size');
  const guidePanelWidth = homeSize(property.tvAppearance, 'guide-panel-width');
  const guidePanelHeight = homeSize(property.tvAppearance, 'guide-panel-height');
  const guideCardWidth = homeSize(property.tvAppearance, 'guide-card-width');
  const guideCardHeight = homeSize(property.tvAppearance, 'guide-card-height');
  const guideAppWidth = homeSize(property.tvAppearance, 'guide-app-width');
  const guideAppHeight = homeSize(property.tvAppearance, 'guide-app-height');
  const tileStyle = (width: number | undefined, height: number | undefined): React.CSSProperties | undefined =>
    width === undefined && height === undefined ? undefined : { width: `${width ?? 100}%`, height: `${height ?? 100}%`, justifySelf: 'start', alignSelf: 'start', minWidth: 0 };
  const [present, setPresent] = useState(open);
  const [activeTabIdx, setActiveTabIdx] = useState(designPreview === 'apps' ? TABS.findIndex(tab => tab.id === 'apps') : 0);
  const [focusZone, setFocusZone] = useState<'tabs' | 'items'>('tabs');
  const [focusedItemIdx, setFocusedItemIdx] = useState(0);
  const [launchFeedback, setLaunchFeedback] = useState<string | null>(null);
  const [apps, setApps] = useState<LaunchableApp[]>(() => designPreview === 'apps' ? [{ name: 'Пример видео', packageName: 'sample.video' }, { name: 'Пример кино', packageName: 'sample.films' }] : []);
  const [appsStatus, setAppsStatus] = useState<'loading' | 'ready' | 'unavailable'>(designPreview === 'apps' ? 'ready' : 'loading');
  /** Index (in the current tab) of the guide card opened with OK/Enter, or null. */
  const [detailIdx, setDetailIdx] = useState<number | null>(designPreview === 'guide-detail' ? 0 : null);
  const [customPath, setCustomPath] = useState<number[]>([]);
  const [customDetail, setCustomDetail] = useState<CustomGuideNode | null>(null);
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
  const previousPreviewGuide = useRef({ guide: property.guestGuide, custom: property.customGuide });
  // New sample data can remove or reorder a selected item. Do not keep stale
  // indexes or a detail object from the preceding draft in the preview.
  useEffect(() => {
    const previous = previousPreviewGuide.current;
    previousPreviewGuide.current = { guide: property.guestGuide, custom: property.customGuide };
    if (!designPreview || (previous.guide === property.guestGuide && previous.custom === property.customGuide)) return;
    setFocusedItemIdx(0); setDetailIdx(designPreview === 'guide-detail' ? 0 : null); setCustomPath([]); setCustomDetail(null);
  }, [property.guestGuide, property.customGuide, designPreview]);
  useEffect(() => {
    if (!open || designPreview) return;
    const idx = TABS.findIndex((tab) => tab.id === initialTab);
    if (idx >= 0) {
      setActiveTabIdx(idx);
      setFocusZone('tabs');
      setFocusedItemIdx(0);
      setCustomPath([]);
      setCustomDetail(null);
      // The home screen's “Об отеле” entry opens the hotel story directly.
      const hotelIndex = initialTab === 'local'
        ? property.guestGuide.filter((item) => item.category === 'local').findIndex((item) => item.title.trim().toLocaleLowerCase('ru') === 'об отеле')
        : -1;
      setDetailIdx(hotelIndex >= 0 ? hotelIndex : null);
    }
  }, [open, initialTab, property.guestGuide, designPreview]);

  const filteredItems =
    activeTab === 'all'
      ? property.guestGuide
      : property.guestGuide.filter(
          (g) => g.category === activeTab
        );

  const customRoots = property.customGuide ?? [];
  const customLevel = customGuideLevel(customRoots, customPath);
  const customParent = customLevel.parent;
  const customItems = customLevel.items;
  const itemCount = activeTab === 'apps' ? apps.length : activeTab === 'custom' ? customItems.length : filteredItems.length;

  const pageSize = activeTab === 'apps' ? APP_PAGE_SIZE : GUIDE_PAGE_SIZE;
  const page = Math.floor(focusedItemIdx / pageSize);
  const pages = Math.max(1, Math.ceil(itemCount / pageSize));
  const pageStart = page * pageSize;

  const conciergeUrl = conciergePath ? `${window.location.origin}${conciergePath}` : '';

  const columns = activeTab === 'apps' ? APP_COLUMNS : GUIDE_COLUMNS;
  const detailItem = customDetail
    ? { ...customDetail, category: 'local' as const, highlight: undefined }
    : detailIdx !== null && activeTab !== 'apps' && activeTab !== 'custom' ? filteredItems[detailIdx] ?? null : null;

  function openCustomNode(index: number) {
    const node = customItems[index];
    if (!node) return;
    if (node.children.length) {
      setCustomPath(prev => [...prev, index - customLevel.offset]);
      setFocusedItemIdx(0);
    } else {
      setFocusedItemIdx(index);
      setCustomDetail(node);
    }
  }
  function leaveCustomLevel() {
    if (!customPath.length) return;
    const previousPath = customPath.slice(0, -1);
    const priorLevel = customGuideLevel(customRoots, previousPath);
    const selection = customPath[customPath.length - 1] + priorLevel.offset;
    setCustomPath(previousPath);
    setFocusedItemIdx(selection);
  }
  function backCustom() {
    if (customDetail) { setCustomDetail(null); return; }
    if (customPath.length) { leaveCustomLevel(); return; }
    onClose();
  }

  function showFeedback(message: string, ms: number) {
    if (feedbackTimerRef.current) window.clearTimeout(feedbackTimerRef.current);
    setLaunchFeedback(message);
    feedbackTimerRef.current = window.setTimeout(() => setLaunchFeedback(null), ms);
  }

  // Query only when the section opens; an older APK cannot provide this capability.
  useEffect(() => {
    if (!open || activeTab !== 'apps' || designPreview) return;
    setAppsStatus('loading');
    const onApps = (event: Event) => {
      try {
        const json = (event as CustomEvent<string>).detail;
        setApps(guestEntertainmentApps(parseLaunchableApps(json), property.guestAppPackages));
        setAppsStatus('ready');
      } catch { setApps([]); setAppsStatus('unavailable'); }
    };
    window.addEventListener('tv-apps-loaded', onApps);
    const timer = window.setTimeout(() => {
      try {
        if (window.AndroidBridge?.requestLaunchableApps) {
          window.AndroidBridge.requestLaunchableApps();
        } else if (window.AndroidBridge?.getLaunchableApps) {
          setApps(guestEntertainmentApps(parseLaunchableApps(window.AndroidBridge.getLaunchableApps()), property.guestAppPackages));
          setAppsStatus('ready');
        } else {
          setApps([]); setAppsStatus('unavailable');
        }
      } catch { setApps([]); setAppsStatus('unavailable'); }
    }, 0);
    return () => { window.clearTimeout(timer); window.removeEventListener('tv-apps-loaded', onApps); };
  }, [open, activeTab, property.guestAppPackages, designPreview]);

  function activateApp(app: LaunchableApp) {
    if (designPreview) return;
    if (!window.AndroidBridge?.launchApp) {
      showFeedback('Запуск приложений доступен только на телевизоре с обновлённым приложением.', 4000);
      return;
    }
    window.AndroidBridge.launchApp(app.packageName);
    showFeedback(`Запуск ${app.name}...`, 2500);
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

  useEffect(() => {
    if (contentRef.current) contentRef.current.scrollTop = 0;
  }, [activeTabIdx, detailIdx, customDetail, customPath]);

  // Configurable inactivity auto-return timer (returns to main TV display)
  useEffect(() => {
    if (!open || designPreview) return;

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
  }, [open, onClose, inactivityTimeoutMs, designPreview]);

  // Full D-Pad remote navigation (Arrow keys, Enter/OK, Escape/Back)
  useEffect(() => {
    if (!open || designPreview) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const k = tvKey(e);
      if (e.repeat) { if (k) e.preventDefault(); return; }
      if (activeTab === 'custom' && customDetail) {
        if (k === 'down') { e.preventDefault(); contentRef.current?.scrollBy(0, 120); }
        else if (k === 'up' && contentRef.current && contentRef.current.scrollTop > 0) { e.preventDefault(); contentRef.current.scrollBy(0, -120); }
        else if (k === 'back' || k === 'ok' || k === 'up') { e.preventDefault(); setCustomDetail(null); }
        return;
      }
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
          const next = Math.min(detailIdx + 1, itemCount - 1);
          setDetailIdx(next);
          setFocusedItemIdx(next);
        } else if (k === 'left' && itemCount > 0) {
          e.preventDefault();
          const prev = Math.max(detailIdx - 1, 0);
          setDetailIdx(prev);
          setFocusedItemIdx(prev);
        }
        return;
      }

      if (k === 'back') {
        e.preventDefault();
        if (activeTab === 'custom') backCustom(); else onClose();
        return;
      }

      if (focusZone === 'tabs') {
        if (k === 'right') {
          e.preventDefault();
          setCustomPath([]); setCustomDetail(null);
          setActiveTabIdx((prev) => Math.min(prev + 1, TABS.length - 1));
          setFocusedItemIdx(0);
        } else if (k === 'left') {
          e.preventDefault();
          setCustomPath([]); setCustomDetail(null);
          setActiveTabIdx((prev) => Math.max(prev - 1, 0));
          setFocusedItemIdx(0);
        } else if ((k === 'down' || k === 'ok') && itemCount > 0 && activeTab !== 'wifi') {
          e.preventDefault();
          setFocusZone('items');
          setFocusedItemIdx(0);
        } else if (k === 'up') {
          e.preventDefault();
        }
      } else {
        // Navigating inside cards / apps grid
        if (k === 'right' && itemCount > 0) {
          e.preventDefault();
          setFocusedItemIdx((prev) => moveGrid(prev, itemCount, columns, 'right'));
        } else if (k === 'left' && itemCount > 0) {
          e.preventDefault();
          setFocusedItemIdx((prev) => moveGrid(prev, itemCount, columns, 'left'));
        } else if (k === 'down') {
          e.preventDefault();
          setFocusedItemIdx((prev) => moveGrid(prev, itemCount, columns, 'down'));
        } else if (k === 'up') {
          e.preventDefault();
          if (focusedItemIdx - columns >= 0) setFocusedItemIdx((prev) => moveGrid(prev, itemCount, columns, 'up'));
          else if (activeTab === 'custom' && customPath.length) { leaveCustomLevel(); }
          else setFocusZone('tabs');
        } else if (k === 'ok') {
          e.preventDefault();
          if (activeTab === 'apps') {
            if (apps[focusedItemIdx]) activateApp(apps[focusedItemIdx]);
          } else if (activeTab === 'custom') {
            openCustomNode(focusedItemIdx);
          } else if (filteredItems[focusedItemIdx]) {
            setDetailIdx(focusedItemIdx);
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, focusZone, itemCount, activeTab, focusedItemIdx, detailIdx, columns, filteredItems, apps, customPath, customDetail, customItems, designPreview]);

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
        data-design-element="guidePanel"
        style={{ ...(guidePanelWidth === undefined ? {} : { width: `${guidePanelWidth}%` }), ...(guidePanelHeight === undefined ? {} : { height: `${guidePanelHeight}%` }) }}
        className={`tv-guide-panel relative flex h-full max-h-full w-full max-w-[1600px] flex-col overflow-hidden rounded-lg border border-[#d5b77e]/45 bg-[#101b14] px-6 py-4 shadow-2xl ${open ? 'tv-panel-enter' : 'tv-panel-exit'}`}
        onClick={(e) => e.stopPropagation()}
      >
        {open && scenes?.[detailItem ? 'guide-detail' : activeTab === 'apps' ? 'apps' : 'guide'] && <div className="pointer-events-none absolute inset-0 z-10"><DesignerSceneLayer input={scenes[detailItem ? 'guide-detail' : activeTab === 'apps' ? 'apps' : 'guide']} loadFont={loadSceneFont} imageUrls={sceneImages} /></div>}
        <CornerOrnament className="absolute right-2 top-2 h-16 w-16 -scale-x-100 text-[#d5b77e]/45" />
        <CornerOrnament className="absolute bottom-2 left-2 h-16 w-16 -scale-y-100 text-[#d5b77e]/45" />
        <div className="tv-guide-header relative isolate flex min-h-[66px] shrink-0 items-center justify-between gap-4 overflow-hidden rounded-md bg-[#19291c] px-5 py-2">
          {property.defaultWelcomeImage && <img src={tvBackground(property.defaultWelcomeImage)} alt="" className="absolute inset-0 -z-20 h-full w-full object-cover object-center opacity-30" />}
          <div aria-hidden="true" className="absolute inset-0 -z-10 bg-gradient-to-r from-[#142117]/95 via-[#142117]/85 to-[#142117]/65" />
          <div>
            <p className="text-sm font-semibold uppercase tracking-[0.2em] text-[#d5b77e]">
              {property.name} · Гид по отелю
            </p>
            <h2 data-design-element="guideHeading" style={{ ...homeOffsetStyle(property.tvAppearance, 'guideHeading'), ...(guideHeadingSize === undefined ? {} : { fontSize: `${guideHeadingSize}px` }) }} className="mt-1 font-serif text-2xl font-normal text-[#f4ecdf]">
              Всё для комфортного отдыха
            </h2>
          </div>
          <button
            onClick={designPreview ? undefined : onClose}
            disabled={Boolean(designPreview)}
            className="flex shrink-0 items-center gap-2 rounded-md border border-[#d5b77e]/45 bg-[#142117]/80 px-3 py-2 text-sm font-medium text-[#f4ecdf]"
          >
            <span>Back — на главный экран</span>
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* D-Pad Tab Bar with Visible Focus Rings */}
        <div ref={tabsRef} className="tv-guide-tabs mt-4 grid shrink-0 grid-cols-8 gap-1">
          {TABS.map((tab, idx) => {
            const isSelected = idx === activeTabIdx;
            const isFocused = focusZone === 'tabs' && isSelected;
            return (
              <button
                key={tab.id}
                ref={(el) => { tabRefs.current[idx] = el; }}
                onClick={() => {
                  setActiveTabIdx(idx);
                  setDetailIdx(null);
                  setCustomPath([]); setCustomDetail(null);
                  setFocusZone('tabs');
                  setFocusedItemIdx(0);
                }}
                className={`flex min-w-0 items-center justify-center gap-1 min-h-[48px] rounded-md px-1 py-2 text-sm font-semibold outline-none ${
                  isSelected
                    ? 'bg-[#dfc897] text-[#172019] shadow-lg'
                    : 'border border-[#d5b77e]/25 bg-[#26382b] text-[#f4ecdf]/90 hover:bg-[#354b38]'
                } ${isFocused ? 'ring-2 ring-[#ead6a9] ring-offset-2 ring-offset-[#121d16]' : ''}`}
              >
                <span title={tab.label} data-design-element="guideTab" style={{ ...homeOffsetStyle(property.tvAppearance, 'guideTab'), ...(guideTabSize === undefined ? {} : { fontSize: `${guideTabSize}px` }) }} className="min-w-0 truncate whitespace-nowrap">{tab.label}</span>
              </button>
            );
          })}
        </div>
        {designPreview && !detailItem && activeTab !== 'wifi' && activeTab !== 'apps' && <div className="mt-2 flex justify-end gap-2 text-sm text-[#f4ecdf] [&_button]:rounded-md [&_button]:border [&_button]:border-[#d5b77e]/50 [&_button]:px-3 [&_button]:py-1 [&_button:disabled]:opacity-40" aria-label="Навигация образца гида">
          {activeTab === 'custom' && customPath.length > 0 && <button type="button" onClick={leaveCustomLevel}>К разделу выше</button>}
          <button type="button" disabled={page === 0} onClick={() => { setFocusZone('items'); setFocusedItemIdx((page - 1) * pageSize); }}>Предыдущая страница</button>
          <button type="button" disabled={page + 1 >= pages} onClick={() => { setFocusZone('items'); setFocusedItemIdx((page + 1) * pageSize); }}>Следующая страница</button>
        </div>}
        <p className="tv-guide-hint mt-2 text-right text-sm text-[#e5d6ba]/70">
          {detailItem ? '▲ ▼ Текст · ◀ ▶ Карточки · Back — назад' : focusZone === 'tabs' ? '◀ ▶ Разделы · ▼ Карточки · Back — домой' : '◀ ▶ ▲ ▼ Выбор · OK — открыть · ▲ к разделам'}
          {!detailItem && activeTab !== 'wifi' && pages > 1 && <span className="ml-4 text-[#ead6a9]">Страница {page + 1} / {pages}</span>}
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
        <div ref={contentRef} className={`tv-guide-content mt-2 min-h-0 flex-1 p-1 ${detailItem ? 'overflow-y-auto no-scrollbar' : 'overflow-hidden'}`}>
          {detailItem ? (
            <div
              data-testid="guide-detail"
              role="region"
              aria-label={detailItem.title}
              className="overflow-hidden rounded-md border border-[#d5b77e]/45 bg-[#1b2a1e]"
            >
              {detailItem.title.trim().toLocaleLowerCase('ru') === 'об отеле' && property.defaultWelcomeImage && (
                <div className="relative h-[28vh] min-h-[180px] overflow-hidden md:h-[34vh]">
                  <img src={tvBackground(property.defaultWelcomeImage)} alt="" className="h-full w-full object-cover" />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#1b2a1e] via-[#1b2a1e]/10 to-transparent" />
                  <div className="absolute bottom-0 left-0 p-6 md:px-10">
                    <p className="text-sm font-semibold uppercase tracking-[0.2em] text-[#e0c997]">{property.name} · добро пожаловать</p>
                    <h3 data-design-element="guideDetailHeading" style={{ ...homeOffsetStyle(property.tvAppearance, 'guideDetailHeading'), ...(guideDetailHeadingSize === undefined ? {} : { fontSize: `${guideDetailHeadingSize}px` }) }} className="mt-2 font-serif text-4xl font-semibold text-[#fff9ed] md:text-5xl">{detailItem.title}</h3>
                  </div>
                </div>
              )}
              <div className="p-6 md:px-10 md:pb-8">
                {!(detailItem.title.trim().toLocaleLowerCase('ru') === 'об отеле' && property.defaultWelcomeImage) && (
                  <h3 data-design-element="guideDetailHeading" style={{ ...homeOffsetStyle(property.tvAppearance, 'guideDetailHeading'), ...(guideDetailHeadingSize === undefined ? {} : { fontSize: `${guideDetailHeadingSize}px` }) }} className="font-serif text-4xl font-semibold text-[#fff9ed]">{detailItem.title}</h3>
                )}
                {detailItem.highlight && (
                  <p className="mt-3 text-lg font-medium text-[#e0c997]">{detailItem.highlight}</p>
                )}
                <p data-design-element="guideDetailText" style={{ ...homeOffsetStyle(property.tvAppearance, 'guideDetailText'), ...(guideDetailTextSize === undefined ? {} : { fontSize: `${guideDetailTextSize}px` }) }} className="mt-4 max-w-5xl whitespace-pre-line text-lg leading-relaxed text-[#f4ecdf]/90 md:text-xl">
                  {detailItem.description}
                </p>
                <div className="mt-6 flex flex-wrap items-center justify-between gap-4">
                  <button type="button" onClick={() => { setDetailIdx(null); setCustomDetail(null); }} className="min-h-[52px] rounded-md border border-[#d5b77e]/50 bg-[#d5b77e]/10 px-6 py-3 text-base font-semibold text-[#f4ecdf] hover:bg-[#d5b77e]/20">
                    Вернуться к гиду
                  </button>
                  {!customDetail && <span className="text-base text-[#e5d6ba]/70">{(detailIdx ?? 0) + 1} / {itemCount}</span>}
                </div>
              </div>
            </div>
          ) : activeTab === 'wifi' ? (
            <div className="tv-guide-wifi mx-auto max-w-md" data-testid="guest-guide-wifi">
              <WifiQrCard {...effectiveWifi} />
            </div>
          ) : activeTab === 'custom' ? (
            <div className="flex h-full min-h-0 flex-col">
              {customParent && <p className="mb-2 shrink-0 truncate text-sm text-[#e5d6ba]">{customParent.title}{customParent.description ? ` · ${customParent.description}` : ''}</p>}
              {!customItems.length && <p className="text-sm text-[#f4ecdf]/75">Разделы пока не добавлены.</p>}
              <div key={`custom-${customPath.join('-')}-${page}`} className="tv-showcase-page grid min-h-0 flex-1 grid-cols-2 grid-rows-2 gap-2">
                {customItems.slice(pageStart, pageStart + pageSize).map((item, offset) => {
                  const idx = pageStart + offset;
                  const focused = focusZone === 'items' && focusedItemIdx === idx;
                  return <button type="button" key={item.id} data-testid={`custom-guide-${idx}`} data-design-element="guideCard" style={tileStyle(guideCardWidth, guideCardHeight)}
                    onClick={() => { setFocusZone('items'); openCustomNode(idx); }}
                    className={`flex min-h-0 flex-col justify-center overflow-hidden rounded-md border p-4 text-left outline-none ${focused ? 'border-[#e0c997] bg-[#354a36] ring-2 ring-[#ead6a9]' : 'border-[#d5b77e]/25 bg-[#203325]'}`}>
                    <span data-design-element="guideCardTitle" style={{ ...homeOffsetStyle(property.tvAppearance, 'guideCardTitle'), ...(guideCardTitleSize === undefined ? {} : { fontSize: `${guideCardTitleSize}px` }) }} className="font-serif text-xl text-[#f4ecdf]">{item.title}</span>
                    <span data-design-element="guideCardText" style={{ ...homeOffsetStyle(property.tvAppearance, 'guideCardText'), ...(guideCardTextSize === undefined ? {} : { fontSize: `${guideCardTextSize}px` }) }} className="mt-1 line-clamp-2 text-sm text-[#f4ecdf]/75">{item.description || (item.children.length ? 'Открыть раздел' : '')}</span>
                  </button>;
                })}
              </div>
            </div>
          ) : activeTab === 'apps' ? (
            <div className="h-full">
              {appsStatus === 'loading' && <p className="text-lg text-[#f4ecdf]">Загрузка приложений…</p>}
              {appsStatus === 'unavailable' && <p className="text-lg text-[#f4ecdf]">Список доступен на ТВ с обновлённым пилотным приложением.</p>}
              {appsStatus === 'ready' && apps.length === 0 && <p className="text-lg text-[#f4ecdf]">Приложения для гостей пока не добавлены.</p>}
              <div key={`apps-${page}`} className="tv-showcase-page grid h-full grid-cols-4 grid-rows-2 gap-2">
                {apps.slice(pageStart, pageStart + pageSize).map((app, offset) => {
                  const idx = pageStart + offset;
                  const isFocused = focusZone === 'items' && focusedItemIdx === idx;
                  return (
                    <button type="button" key={app.packageName}
                      ref={(el) => { itemRefs.current[idx] = el; }}
                      data-testid={`guide-app-${idx}`} data-design-element="guideAppTile" style={tileStyle(guideAppWidth, guideAppHeight)} data-focused={isFocused ? 'true' : undefined}
                      onClick={() => { setFocusZone('items'); setFocusedItemIdx(idx); activateApp(app); }}
                      className={`flex min-h-0 flex-col items-center justify-center gap-1 rounded-md border bg-[#243528] p-2 text-center outline-none ${
                        isFocused ? 'border-[#ead6a9] ring-2 ring-[#ead6a9]' : 'border-white/15'
                      }`}>
                      {app.icon ? <img src={app.icon} alt="" className="h-10 w-10 object-contain" /> : <Tv className="h-10 w-10 shrink-0 text-[#e9d2a3]" />}
                      <span data-design-element="guideAppsText" style={{ ...homeOffsetStyle(property.tvAppearance, 'guideAppsText'), ...(guideAppsTextSize === undefined ? {} : { fontSize: `${guideAppsTextSize}px` }) }} className="min-w-0 break-words text-sm font-semibold text-white">{app.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div key={`guide-${activeTab}-${page}`} className="tv-showcase-page grid h-full grid-cols-12 gap-3">
              <div className={`grid min-h-0 grid-cols-2 grid-rows-2 gap-2 ${conciergeUrl ? 'col-span-9' : 'col-span-12'}`}>
                {filteredItems.slice(pageStart, pageStart + pageSize).map((item, offset) => {
                  const idx = pageStart + offset;
                  const isFocused = focusZone === 'items' && focusedItemIdx === idx;
                  return (
                    <div
                      key={item.id}
                      ref={(el) => {
                        itemRefs.current[idx] = el;
                      }}
                      data-testid={`guide-card-${idx}`}
                      data-design-element="guideCard" style={tileStyle(guideCardWidth, guideCardHeight)}
                      data-focused={isFocused ? 'true' : undefined}
                      onClick={() => {
                        setFocusZone('items');
                        setFocusedItemIdx(idx);
                        setDetailIdx(idx);
                      }}
                      className={`relative flex min-h-0 flex-col overflow-hidden rounded-md border p-3 ${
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
                        <h3 data-design-element="guideCardTitle" style={{ ...homeOffsetStyle(property.tvAppearance, 'guideCardTitle'), ...(guideCardTitleSize === undefined ? {} : { fontSize: `${guideCardTitleSize}px` }) }} className="mt-1 font-serif text-xl font-normal text-[#f4ecdf]">{item.title}</h3>
                        <p data-design-element="guideCardText" style={{ ...homeOffsetStyle(property.tvAppearance, 'guideCardText'), ...(guideCardTextSize === undefined ? {} : { fontSize: `${guideCardTextSize}px` }) }} className="mt-1 line-clamp-2 text-sm leading-snug text-[#f4ecdf]/80">
                          {item.description}
                        </p>
                      </div>
                      {isFocused && (
                        <p className="mt-1 text-xs font-semibold tracking-wide text-[#e9d2a3]">
                          Нажмите OK для подробностей
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Scannable Tokenized Mobile Concierge QR Card */}
              {conciergeUrl && <div className="relative flex flex-col items-center justify-center rounded-md border border-[#d5b77e]/30 bg-[#1c2d20] p-6 text-center col-span-3">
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
