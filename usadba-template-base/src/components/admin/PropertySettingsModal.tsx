import { isAllowedGuestPackage } from '../../../server/guestAppPolicy';
import { useMemo, useState } from 'react';
import { Plus, Save, Trash2, Upload, X } from 'lucide-react';
import type { AmenityItem, GuestGuideItem, HouseRuleItem, Property, WifiSecurity } from '../../../server/types';
import { updatePropertyApi, uploadImage } from '../../lib/api';
import { changedSettings } from '../../lib/changedSettings';
import { GUEST_ENTERTAINMENT_PACKAGES } from '../../lib/tvApps';
import { CustomGuideEditor } from './CustomGuideEditor';
import { HomeSizeEditor } from './HomeSizeEditor';
import { setOrnamentImage } from '../../lib/tvAppearanceControls';

interface PropertySettingsModalProps {
  property: Property;
  onClose: () => void;
  onSaved: () => void;
}

const ACCENT_PRESETS = [
  { label: 'Старая бронза', hex: '#9a7449' },
  { label: 'Усадебный зелёный', hex: '#294638' },
  { label: 'Тёмный лес', hex: '#1c3027' },
  { label: 'Бордовый бархат', hex: '#6f303a' },
  { label: 'Тёплый камень', hex: '#8a765d' },
];

const APP_TITLES: Record<string, string> = {
  'com.google.android.youtube.tv': 'YouTube',
  'com.netflix.ninja': 'Netflix',
  'com.amazon.amazonvideo.livingroom': 'Prime Video',
  'ru.kinopoisk.tv': 'Кинопоиск',
  'ru.ivi.client': 'Иви',
  'ru.rt.video.app.tv': 'Wink',
  'ru.rutube.app': 'RUTUBE',
  'com.vk.tv': 'VK Видео',
  'ru.more.play': 'ru.more.play',
};

const CITY_PRESETS = [
  { label: 'Орловка', lat: 54.77, lon: 20.60, timezone: 'Europe/Kaliningrad' },
  { label: 'Калининград', lat: 54.71, lon: 20.51, timezone: 'Europe/Kaliningrad' },
  { label: 'Зеленоградск', lat: 54.96, lon: 20.48, timezone: 'Europe/Kaliningrad' },
  { label: 'Светлогорск', lat: 54.94, lon: 20.15, timezone: 'Europe/Kaliningrad' },
  { label: 'Храброво', lat: 54.89, lon: 20.59, timezone: 'Europe/Kaliningrad' },
  { label: 'Балтийск', lat: 54.65, lon: 19.91, timezone: 'Europe/Kaliningrad' },
];

export function PropertySettingsModal({
  property,
  onClose,
  onSaved,
}: PropertySettingsModalProps) {
  const [tab, setTab] = useState<'general' | 'appearance' | 'amenities' | 'guide' | 'sections' | 'apps'>('general');

  const [tvAppearance, setTvAppearance] = useState(property.tvAppearance ?? null);
  const [name, setName] = useState(property.name);
  const [subtitle, setSubtitle] = useState(property.subtitle);
  const [locationLabel, setLocationLabel] = useState(property.locationLabel);
  const [latitude, setLatitude] = useState(String(property.latitude));
  const [longitude, setLongitude] = useState(String(property.longitude));
  const [timezone, setTimezone] = useState(property.timezone || 'Europe/Kaliningrad');
  const [wifiSsid, setWifiSsid] = useState(property.wifiSsid);
  const [wifiPassword, setWifiPassword] = useState(property.wifiPassword);
  const [wifiSecurity, setWifiSecurity] = useState<WifiSecurity>(
    property.wifiSecurity || (property.wifiPassword ? 'WPA' : 'nopass')
  );
  const [wifiHidden, setWifiHidden] = useState(Boolean(property.wifiHidden));
  const [guideInactivitySeconds, setGuideInactivitySeconds] = useState(
    String(property.guideInactivitySeconds || 120)
  );
  const [whatsappContact, setWhatsappContact] = useState(property.whatsappContact);
  const [accentColor, setAccentColor] = useState(property.accentColor);
  const [fontTheme, setFontTheme] = useState<Property['fontTheme']>(property.fontTheme || 'heritage');
  const [showWifi, setShowWifi] = useState(property.showWifi !== false);
  const [showWeather, setShowWeather] = useState(property.showWeather !== false);
  const [showAmenities, setShowAmenities] = useState(property.showAmenities !== false);
  const [showHouseRules, setShowHouseRules] = useState(property.showHouseRules !== false);
  const [showContact, setShowContact] = useState(property.showContact !== false);
  const [defaultCheckoutTime, setDefaultCheckoutTime] = useState(property.defaultCheckoutTime);
  const [defaultWelcomeNote, setDefaultWelcomeNote] = useState(property.defaultWelcomeNote);
  const [quietHours, setQuietHours] = useState(property.quietHours);
  const [farewellMessage, setFarewellMessage] = useState(property.farewellMessage);
  const [checklistText, setChecklistText] = useState(property.checkoutChecklist.join('\n'));
  const [logoUrl, setLogoUrl] = useState(property.logoUrl || '');
  const [defaultWelcomeImage, setDefaultWelcomeImage] = useState(property.defaultWelcomeImage);
  const [defaultCheckoutImage, setDefaultCheckoutImage] = useState(property.defaultCheckoutImage);
  const [uploadingField, setUploadingField] = useState<string | null>(null);

  const [amenities, setAmenities] = useState<AmenityItem[]>(property.amenities);
  const [houseRules, setHouseRules] = useState<HouseRuleItem[]>(property.houseRules);
  const [guestGuide, setGuestGuide] = useState<GuestGuideItem[]>(property.guestGuide);

  const [customGuide, setCustomGuide] = useState(property.customGuide ?? []);
  const [guestApps, setGuestApps] = useState<string[]>(property.guestAppPackages ?? [...GUEST_ENTERTAINMENT_PACKAGES]);
  const [newGuestApp, setNewGuestApp] = useState('');
  const previewProperty = useMemo(() => ({ ...property, name, subtitle, locationLabel, defaultWelcomeNote, defaultWelcomeImage, logoUrl, fontTheme, showWifi, showWeather }), [property, name, subtitle, locationLabel, defaultWelcomeNote, defaultWelcomeImage, logoUrl, fontTheme, showWifi, showWeather]);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleAssetUpload(
    e: React.ChangeEvent<HTMLInputElement>,
    field: 'logo' | 'welcome' | 'checkout'
  ) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingField(field);
    setFormError(null);
    try {
      const { url } = await uploadImage(file, {
        propertyId: property.id,
        category: field === 'logo' ? 'logo' : 'background',
      });
      if (field === 'logo') setLogoUrl(url);
      if (field === 'welcome') setDefaultWelcomeImage(url);
      if (field === 'checkout') setDefaultCheckoutImage(url);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Не удалось загрузить изображение.');
    } finally {
      setUploadingField(null);
    }
  }

  async function handleOrnamentUpload(file: File) {
    setUploadingField('ornament');
    setFormError(null);
    try {
      const { assetId } = await uploadImage(file, { propertyId: property.id, category: 'other' });
      if (!assetId) throw new Error('Сервер не вернул идентификатор изображения.');
      setTvAppearance(current => setOrnamentImage(current, assetId));
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Не удалось загрузить завиток.');
    } finally { setUploadingField(null); }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setFormError(null);
    try {
      const candidate: Partial<Property> = {
        name: name.trim(),
        subtitle: subtitle.trim(),
        locationLabel: locationLabel.trim(),
        latitude: Number(latitude) || property.latitude,
        longitude: Number(longitude) || property.longitude,
        timezone,
        logoUrl: logoUrl.trim() || undefined,
        defaultWelcomeImage: defaultWelcomeImage.trim() || property.defaultWelcomeImage,
        defaultCheckoutImage: defaultCheckoutImage.trim() || property.defaultCheckoutImage,
        wifiSsid: wifiSsid.trim(),
        wifiPassword: wifiSecurity === 'nopass' ? '' : wifiPassword.trim(),
        wifiSecurity,
        wifiHidden,
        guideInactivitySeconds: Number(guideInactivitySeconds),
        whatsappContact: whatsappContact.trim(),
        accentColor,
        fontTheme,
        tvAppearance,
        showWifi,
        showWeather,
        showAmenities,
        showHouseRules,
        showContact,
        defaultCheckoutTime: defaultCheckoutTime.trim(),
        defaultWelcomeNote: defaultWelcomeNote.trim(),
        quietHours: quietHours.trim(),
        farewellMessage: farewellMessage.trim(),
        checkoutChecklist: checklistText
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        amenities,
        houseRules,
        guestGuide,
        customGuide,
        guestAppPackages: guestApps,
      };
      const baseline: Partial<Property> = {
        ...property,
        customGuide: property.customGuide ?? [],
        guestAppPackages: property.guestAppPackages ?? [...GUEST_ENTERTAINMENT_PACKAGES],
        wifiSecurity: property.wifiSecurity || (property.wifiPassword ? 'WPA' : 'nopass'),
        wifiHidden: Boolean(property.wifiHidden),
        guideInactivitySeconds: property.guideInactivitySeconds || 120,
        fontTheme: property.fontTheme || 'heritage',
        tvAppearance: property.tvAppearance ?? null,
        showWifi: property.showWifi !== false,
        showWeather: property.showWeather !== false,
        showAmenities: property.showAmenities !== false,
        showHouseRules: property.showHouseRules !== false,
        showContact: property.showContact !== false,
      };
      const patch = changedSettings(candidate, baseline);
      if (Object.keys(patch).length) await updatePropertyApi(property.id, patch);
      onSaved();
      onClose();
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Не удалось сохранить настройки.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className={`max-h-[90vh] w-full ${tab === 'appearance' ? 'max-w-7xl' : 'max-w-3xl'} overflow-y-auto rounded-2xl border border-white/15 bg-neutral-900 p-6 text-white shadow-2xl`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 pb-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-amber-300">
              {property.type === 'hotel' ? 'Оформление отеля' : 'Оформление объекта'}
            </p>
            <h2 className="text-xl font-bold">Настройки отеля и контент ТВ</h2>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-2 text-white/60 hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Sub-tabs */}
        <div className="mt-4 flex flex-wrap gap-2 border-b border-white/10 pb-3">
          {(
            [
              ['general', 'Бренд и Wi-Fi'],
              ['appearance', 'Размеры ТВ'],
              ['amenities', 'Удобства и правила'],
              ['guide', 'Карточки гида'],
              ['sections', 'Свои разделы'],
              ['apps', 'Приложения'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${
                tab === id
                  ? 'bg-amber-400 text-neutral-950'
                  : 'bg-white/5 text-white/70 hover:bg-white/10'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {tab === 'appearance' && <HomeSizeEditor property={previewProperty} value={tvAppearance} onChange={setTvAppearance} onUploadOrnament={handleOrnamentUpload} uploadingOrnament={uploadingField !== null} onFontBusyChange={busy => setUploadingField(busy ? 'font' : null)} />}
          {tab === 'general' && (
            <>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs text-white/70">Название отеля</label>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-white/70">Подзаголовок / корпус</label>
                  <input
                    value={subtitle}
                    onChange={(e) => setSubtitle(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="block text-xs text-white/70">Город / местоположение</label>
                  <input
                    value={locationLabel}
                    onChange={(e) => setLocationLabel(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-white/70">Широта для погоды</label>
                  <input
                    type="number"
                    step="0.0001"
                    value={latitude}
                    onChange={(e) => setLatitude(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-white/70">Долгота для погоды</label>
                  <input
                    type="number"
                    step="0.0001"
                    value={longitude}
                    onChange={(e) => setLongitude(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 font-mono text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-white/70">Часовой пояс объекта</label>
                <input
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  placeholder="Europe/Kaliningrad"
                  className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 font-mono text-sm"
                />
              </div>

              <div>
                <label className="block text-xs text-white/70">Быстрый выбор локации для прогноза</label>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {CITY_PRESETS.map((city) => (
                    <button
                      type="button"
                      key={city.label}
                      onClick={() => {
                        setLocationLabel(city.label);
                        setLatitude(String(city.lat));
                        setLongitude(String(city.lon));
                        setTimezone(city.timezone);
                      }}
                      className="rounded-full border border-white/15 bg-white/5 px-3 py-1 text-[11px] text-white/80 hover:border-amber-400/50 hover:bg-amber-400/15 hover:text-amber-200"
                    >
                      {city.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs text-white/70">Время выезда по умолчанию</label>
                  <input
                    value={defaultCheckoutTime}
                    onChange={(e) => setDefaultCheckoutTime(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-white/70">Часы тишины</label>
                  <input
                    value={quietHours}
                    onChange={(e) => setQuietHours(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="block text-xs text-white/70">Имя сети Wi-Fi</label>
                  <input
                    value={wifiSsid}
                    onChange={(e) => setWifiSsid(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-white/70">Пароль Wi-Fi</label>
                  <input
                    value={wifiPassword}
                    onChange={(e) => setWifiPassword(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs text-white/70" htmlFor="wifi-security">Защита Wi-Fi</label>
                  <select
                    id="wifi-security"
                    data-testid="wifi-security-select"
                    value={wifiSecurity}
                    onChange={(e) => setWifiSecurity(e.target.value as WifiSecurity)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm"
                  >
                    <option value="WPA">WPA / WPA2 Personal</option>
                    <option value="WPA3">WPA3 Personal</option>
                    <option value="WEP">WEP (устаревший)</option>
                    <option value="nopass">Открытая сеть</option>
                  </select>
                  <label className="mt-2 flex items-center gap-2 text-xs text-white/70">
                    <input
                      type="checkbox"
                      data-testid="wifi-hidden-checkbox"
                      checked={wifiHidden}
                      onChange={(e) => setWifiHidden(e.target.checked)}
                    />
                    Скрытая сеть (SSID не передаётся)
                  </label>
                </div>
                <div>
                  <label className="block text-xs text-white/70" htmlFor="guide-inactivity">
                    Автозакрытие гида (секунды)
                  </label>
                  <input
                    id="guide-inactivity"
                    data-testid="guide-inactivity-input"
                    type="number"
                    min={15}
                    max={600}
                    value={guideInactivitySeconds}
                    onChange={(e) => setGuideInactivitySeconds(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-white/70">Контакт службы заботы</label>
                  <input
                    value={whatsappContact}
                    onChange={(e) => setWhatsappContact(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-white/70">Акцентный цвет темы ТВ</label>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {ACCENT_PRESETS.map((p) => (
                    <button
                      type="button"
                      key={p.hex}
                      onClick={() => setAccentColor(p.hex)}
                      className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs ${
                        accentColor === p.hex
                          ? 'border-white bg-white/15 font-semibold'
                          : 'border-white/15 bg-black/30 text-white/70'
                      }`}
                    >
                      <span
                        className="h-3.5 w-3.5 rounded-full"
                        style={{ backgroundColor: p.hex }}
                      />
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs text-white/70">Типографика гостевого экрана</label>
                  <select value={fontTheme} onChange={(e) => setFontTheme(e.target.value as Property['fontTheme'])} className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm">
                    <option value="heritage">Усадебная · антиква и Inter</option>
                    <option value="editorial">Редакционная · классическая антиква</option>
                    <option value="modern">Современная · Inter</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-white/70">Что показывать на главном экране</label>
                  <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-white/80">
                    <label className="flex gap-2"><input type="checkbox" checked={showWifi} onChange={(e) => setShowWifi(e.target.checked)} /> Wi-Fi и QR</label>
                    <label className="flex gap-2"><input type="checkbox" checked={showWeather} onChange={(e) => setShowWeather(e.target.checked)} /> Погода</label>

                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs text-white/70">Текст приветствия</label>
                <textarea
                  rows={2}
                  value={defaultWelcomeNote}
                  onChange={(e) => setDefaultWelcomeNote(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs text-white/70">
                  Checkout Checklist (one step per line)
                </label>
                <textarea
                  rows={3}
                  value={checklistText}
                  onChange={(e) => setChecklistText(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs text-white/70">Сообщение при выезде</label>
                <input
                  value={farewellMessage}
                  onChange={(e) => setFarewellMessage(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 rounded-xl border border-white/10 bg-black/30 p-3.5 sm:grid-cols-3">
                <div>
                  <label className="block text-[11px] font-medium text-white/70">Логотип отеля</label>
                  <label className="mt-1.5 inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-3 py-2 text-xs hover:bg-white/20">
                    <Upload className="h-3.5 w-3.5" />
                    <span>{uploadingField === 'logo' ? 'Загрузка…' : 'Загрузить логотип'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => handleAssetUpload(e, 'logo')}
                      className="hidden"
                    />
                  </label>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-white/70">Фон приветствия</label>
                  <label className="mt-1.5 inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-3 py-2 text-xs hover:bg-white/20">
                    <Upload className="h-3.5 w-3.5" />
                    <span>{uploadingField === 'welcome' ? 'Загрузка…' : 'Загрузить фон'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => handleAssetUpload(e, 'welcome')}
                      className="hidden"
                    />
                  </label>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-white/70">Фон экрана выезда</label>
                  <label className="mt-1.5 inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-3 py-2 text-xs hover:bg-white/20">
                    <Upload className="h-3.5 w-3.5" />
                    <span>{uploadingField === 'checkout' ? 'Загрузка…' : 'Загрузить фон'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => handleAssetUpload(e, 'checkout')}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>
            </>
          )}

          {tab === 'amenities' && (
            <div className="space-y-5">
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-sm font-semibold">Удобства объекта (на главном экране «Усадьбы» скрыты)</h3>
                  <button
                    type="button"
                    onClick={() =>
                      setAmenities((prev) => [
                        ...prev,
                        { id: `am-${Date.now()}`, icon: 'concierge', title: 'Concierge', subtitle: '24/7 Support' },
                      ])
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 text-xs hover:bg-white/20"
                  >
                    <Plus className="h-3 w-3" /> Add Amenity
                  </button>
                </div>
                <div className="space-y-2">
                  {amenities.map((am, idx) => (
                    <div key={am.id} className="grid grid-cols-12 gap-2">
                      <select
                        value={am.icon}
                        onChange={(e) => {
                          const next = [...amenities];
                          next[idx] = { ...am, icon: e.target.value as AmenityItem['icon'] };
                          setAmenities(next);
                        }}
                        className="col-span-3 rounded-xl border border-white/15 bg-black/50 px-2.5 py-2 text-xs"
                      >
                        <option value="wifi">Wi-Fi</option>
                        <option value="tv">Smart TV</option>
                        <option value="gym">Спортзал</option>
                        <option value="pool">Бассейн</option>
                        <option value="kitchen">Кухня</option>
                        <option value="spa">Спа</option>
                        <option value="parking">Парковка</option>
                        <option value="concierge">Служба заботы</option>
                      </select>
                      <input
                        value={am.title}
                        onChange={(e) => {
                          const next = [...amenities];
                          next[idx] = { ...am, title: e.target.value };
                          setAmenities(next);
                        }}
                        placeholder="Title"
                        className="col-span-4 rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-xs"
                      />
                      <input
                        value={am.subtitle}
                        onChange={(e) => {
                          const next = [...amenities];
                          next[idx] = { ...am, subtitle: e.target.value };
                          setAmenities(next);
                        }}
                        placeholder="Subtitle"
                        className="col-span-4 rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => setAmenities((prev) => prev.filter((_, i) => i !== idx))}
                        className="col-span-1 flex items-center justify-center rounded-xl border border-rose-500/30 text-rose-300 hover:bg-rose-500/15"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-sm font-semibold">Правила проживания (на главном экране «Усадьбы» скрыты)</h3>
                  <button
                    type="button"
                    onClick={() =>
                      setHouseRules((prev) => [
                        ...prev,
                        { id: `hr-${Date.now()}`, icon: 'info', label: 'New house rule' },
                      ])
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 text-xs hover:bg-white/20"
                  >
                    <Plus className="h-3 w-3" /> Add Rule
                  </button>
                </div>
                <div className="space-y-2">
                  {houseRules.map((hr, idx) => (
                    <div key={hr.id} className="grid grid-cols-12 gap-2">
                      <select
                        value={hr.icon}
                        onChange={(e) => {
                          const next = [...houseRules];
                          next[idx] = { ...hr, icon: e.target.value as HouseRuleItem['icon'] };
                          setHouseRules(next);
                        }}
                        className="col-span-4 rounded-xl border border-white/15 bg-black/50 px-2.5 py-2 text-xs"
                      >
                        <option value="no-smoking">Не курить</option>
                        <option value="no-visitors">Соблюдать тишину</option>
                        <option value="no-pets">Без животных</option>
                        <option value="quiet">Тихо</option>
                        <option value="moon">Ночь</option>
                        <option value="info">Информация</option>
                      </select>
                      <input
                        value={hr.label}
                        onChange={(e) => {
                          const next = [...houseRules];
                          next[idx] = { ...hr, label: e.target.value };
                          setHouseRules(next);
                        }}
                        className="col-span-7 rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => setHouseRules((prev) => prev.filter((_, i) => i !== idx))}
                        className="col-span-1 flex items-center justify-center rounded-xl border border-rose-500/30 text-rose-300 hover:bg-rose-500/15"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {tab === 'guide' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold">Карточки гида и меню ресторана</h3>
                <button
                  type="button"
                  onClick={() =>
                    setGuestGuide((prev) => [
                      ...prev,
                      {
                        id: `gg-${Date.now()}`,
                        category: 'services',
                        title: 'Новая карточка',
                        description: '',
                        highlight: '',
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 text-xs hover:bg-white/20"
                >
                  <Plus className="h-3 w-3" /> Добавить карточку
                </button>
              </div>
              <p className="text-xs text-white/65">Для меню ресторана добавьте карточку с категорией «Ресторан». Укажите название блюда, описание и цену в поле пометки. Сохраните изменения кнопкой внизу.</p>
              {guestGuide.map((item, idx) => (
                <div
                  key={item.id}
                  className="space-y-2 rounded-xl border border-white/10 bg-black/30 p-3"
                >
                  <div className="grid grid-cols-12 gap-2">
                    <select
                      value={item.category}
                      onChange={(e) => {
                        const next = [...guestGuide];
                        next[idx] = {
                          ...item,
                          category: e.target.value as GuestGuideItem['category'],
                        };
                        setGuestGuide(next);
                      }}
                      className="col-span-3 rounded-lg border border-white/15 bg-black/60 px-2 py-1.5 text-xs"
                    >
                      <option value="room">В номере</option>
                      <option value="dining">Ресторан</option>
                      <option value="services">Служба заботы</option>
                      <option value="local">Места и услуги</option>
                    </select>
                    <input
                      value={item.title}
                      onChange={(e) => {
                        const next = [...guestGuide];
                        next[idx] = { ...item, title: e.target.value };
                        setGuestGuide(next);
                      }}
                      placeholder="Название карточки или блюда"
                      className="col-span-5 rounded-lg border border-white/15 bg-black/60 px-2.5 py-1.5 text-xs"
                    />
                    <input
                      value={item.highlight || ''}
                      onChange={(e) => {
                        const next = [...guestGuide];
                        next[idx] = { ...item, highlight: e.target.value };
                        setGuestGuide(next);
                      }}
                      placeholder="Пометка или цена"
                      className="col-span-3 rounded-lg border border-white/15 bg-black/60 px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => setGuestGuide((prev) => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 flex items-center justify-center rounded-lg border border-rose-500/30 text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <textarea
                    rows={2}
                    value={item.description}
                    onChange={(e) => {
                      const next = [...guestGuide];
                      next[idx] = { ...item, description: e.target.value };
                      setGuestGuide(next);
                    }}
                    className="w-full rounded-lg border border-white/15 bg-black/60 px-2.5 py-1.5 text-xs"
                  />
                </div>
              ))}
            </div>
          )}

          {tab === 'sections' && <CustomGuideEditor nodes={customGuide} onChange={setCustomGuide} />}
          {tab === 'apps' && <div className="space-y-3">
            <h3 className="text-sm font-semibold">Приложения в гостевой витрине</h3>
            <p className="text-xs text-white/65">Добавляйте только приложения для просмотра. На ТВ появятся только установленные и доступные к запуску приложения из списка. Это не установка и не блокировка системных настроек.</p>
            <div className="grid gap-2 sm:grid-cols-2">{[...GUEST_ENTERTAINMENT_PACKAGES].map(pkg => <label key={pkg} className="flex items-center gap-3 rounded-lg border border-white/10 bg-black/30 px-3 py-2">
              <input type="checkbox" checked={guestApps.includes(pkg)} onChange={event => setGuestApps(current => event.target.checked ? [...current, pkg] : current.filter(value => value !== pkg))} />
              <span className="min-w-0"><span className="block text-sm">{APP_TITLES[pkg] || pkg}</span><span className="block break-all font-mono text-xs text-white/50">{pkg}</span></span>
            </label>)}</div>
            {guestApps.filter(pkg => !GUEST_ENTERTAINMENT_PACKAGES.has(pkg)).map(pkg => <div key={pkg} className="flex items-center gap-2 rounded-lg border border-white/10 bg-black/30 px-3 py-2">
              <span className="min-w-0 flex-1 break-all font-mono text-xs">{pkg}</span>
              <button type="button" aria-label={`Убрать ${pkg}`} onClick={() => setGuestApps(current => current.filter(value => value !== pkg))} className="rounded-lg p-1 text-rose-300"><Trash2 className="h-4 w-4" /></button>
            </div>)}
            <div className="flex gap-2"><input value={newGuestApp} onChange={event => setNewGuestApp(event.target.value)} placeholder="Например, com.example.tv" className="min-w-0 flex-1 rounded-lg border border-white/15 bg-black/50 px-3 py-2 text-sm" />
              <button type="button" onClick={() => {
                const pkg = newGuestApp.trim();
                if (!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(pkg) || pkg.length > 255) { setFormError('Укажите корректное имя пакета Android.'); return; }
                if (!isAllowedGuestPackage(pkg)) { setFormError('Системные приложения и настройки нельзя добавить в гостевую витрину.'); return; }
                if (guestApps.includes(pkg)) { setFormError('Это приложение уже добавлено.'); return; }
                if (guestApps.length >= 80) { setFormError('Можно добавить не более 80 приложений.'); return; }
                setGuestApps(current => [...current, pkg]); setNewGuestApp(''); setFormError(null);
              }} className="rounded-lg bg-white/10 px-3 py-2 text-sm">Добавить</button></div>
          </div>}
          {formError && <p role="alert" className="rounded-lg border border-rose-400/30 bg-rose-400/10 p-3 text-sm text-rose-200">{formError}</p>}
          <p className="text-xs text-white/60">После сохранения настройки отправляются на все экраны объекта. Устройства и приложения не устанавливаются и не изменяются.</p>
          <div className="flex justify-end gap-2.5 border-t border-white/10 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-white/15 px-4 py-2 text-sm text-white/80 hover:bg-white/10"
            >
              Отмена
            </button>
            <button
              type="submit"
              disabled={saving || uploadingField !== null}
              className="inline-flex items-center gap-2 rounded-xl bg-amber-400 px-5 py-2 text-sm font-semibold text-neutral-950 hover:bg-amber-300"
            >
              <Save className="h-4 w-4" />
              {saving ? 'Сохранение…' : 'Сохранить настройки'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
