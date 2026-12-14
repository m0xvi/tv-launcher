import { Cloud, CloudRain, CloudSun, Moon, Sun } from 'lucide-react';
import type { WeatherDay, WeatherForecast } from '../../../server/types';

function WeatherIcon({
  condition,
  className = 'h-5 w-5',
}: {
  condition: WeatherDay['condition'];
  className?: string;
}) {
  switch (condition) {
    case 'clear_night':
      return <Moon className={`${className} text-amber-200`} />;
    case 'clear_day':
      return <Sun className={`${className} text-amber-300`} />;
    case 'partly_cloudy':
      return <CloudSun className={`${className} text-amber-200`} />;
    case 'rain':
      return <CloudRain className={`${className} text-sky-300`} />;
    default:
      return <Cloud className={`${className} text-slate-200`} />;
  }
}

function formatUpdated(iso: string | null, timeZone?: string): string | null {
  if (!iso) return null;
  try {
    return new Intl.DateTimeFormat('ru-RU', {
      timeZone: timeZone || undefined,
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return null;
  }
}

/**
 * Weather is never fabricated (AUD-014): when the provider has not answered the card
 * says so, and stale data is labelled with the time it was actually fetched.
 */
export function WeatherCard({ weather, compact = false }: { weather: WeatherForecast; compact?: boolean }) {
  if (compact) {
    const unavailable = weather.status === 'unavailable' || weather.currentTemp === null;
    const updated = formatUpdated(weather.updatedAt, weather.timeZone);
    return (
      <div data-testid="weather-card" data-weather-status={unavailable ? 'unavailable' : weather.status} className="mt-3 flex flex-col items-end text-[#f4ecdf]">
        <div className="flex items-center gap-2">
          {unavailable ? <Cloud className="h-5 w-5 text-[#d5b77e]/70" /> : <WeatherIcon condition={weather.condition ?? 'cloudy'} className="h-6 w-6" />}
          <span className="text-lg font-medium">{unavailable ? 'Погода недоступна' : `${weather.currentTemp}°`}</span>
        </div>
        {!unavailable && weather.status === 'stale' && <span className="mt-1 text-xs text-[#e2d3b9]">{updated ? `Обновлено ${updated}` : 'Данные не обновлены'}</span>}
      </div>
    );
  }
  if (weather.status === 'unavailable' || weather.currentTemp === null) {
    return (
      <div
        data-testid="weather-card"
        data-weather-status="unavailable"
        className="w-full rounded-md border border-white/15 bg-[#172019]/72 p-5 shadow-xl backdrop-blur-md border-[#d5b77e]/25"
      >
        <div className="flex items-center gap-3">
          <Cloud className="h-8 w-8 text-slate-300/70" />
          <div>
            <p className="text-base font-medium text-white/90">Погода недоступна</p>
            <p className="text-sm text-white/60">{weather.locationLabel}</p>
          </div>
        </div>
      </div>
    );
  }

  const updated = formatUpdated(weather.updatedAt, weather.timeZone);
  return (
    <div
      data-testid="weather-card"
      data-weather-status={weather.status}
      className="w-full rounded-md border border-white/15 bg-[#172019]/72 p-5 shadow-xl backdrop-blur-md border-[#d5b77e]/25"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <WeatherIcon condition={weather.condition ?? 'cloudy'} className="h-8 w-8" />
          <span className="text-4xl font-light tracking-tight text-white">
            {weather.currentTemp}°
          </span>
        </div>
        <div className="text-right">
          <p className="text-sm font-medium text-white/90">Сейчас · {weather.locationLabel}</p>
        </div>
      </div>

      {weather.days.length > 0 && (
        <div className="mt-3.5 grid grid-cols-3 gap-2 border-t border-white/10 pt-3.5">
          {weather.days.map((day) => (
            <div key={day.date || day.label} className="flex flex-col items-center text-center">
              <span className="text-xs font-medium text-white/80">{day.label}</span>
              <WeatherIcon condition={day.condition} className="my-1.5 h-6 w-6" />
              <div className="text-sm">
                <span className="font-semibold text-white">{day.high}°</span>{' '}
                <span className="text-white/65">{day.low}°</span>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="mt-2.5 flex justify-between gap-2">
        <span className={`text-xs tracking-wide ${weather.status === 'stale' ? 'text-amber-200/90' : 'text-white/55'}`}>
          {updated ? `${weather.status === 'stale' ? 'Последнее обновление' : 'Обновлено'} ${updated}` : ''}
        </span>
        <span className="text-xs tracking-wide text-white/55">{weather.provider}</span>
      </div>
    </div>
  );
}
