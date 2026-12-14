import { Lock, Wifi } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import type { WifiSecurity } from '../../../server/types';
import { formatWifiQrString } from '../../lib/api';

interface WifiQrCardProps {
  ssid: string;
  password: string;
  security?: WifiSecurity;
  hidden?: boolean;
}

const SECURITY_LABEL: Record<WifiSecurity, string> = {
  WPA: 'WPA/WPA2',
  WPA3: 'WPA3',
  WEP: 'WEP',
  nopass: 'Без пароля',
};

export function WifiQrCard({ ssid, password, security, hidden = false }: WifiQrCardProps) {
  const qrValue = formatWifiQrString(ssid, password, security, hidden);
  const sec: WifiSecurity = security || (password ? 'WPA' : 'nopass');

  return (
    <div className="w-full rounded-2xl border border-[#d5b77e]/30 bg-[#172019]/72 p-5 shadow-xl backdrop-blur-md">
      <div className="mb-3.5 flex items-center gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#d5b77e]/15 text-[#e8d2a9]">
          <Wifi className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <h3 className="text-lg font-semibold leading-tight text-white">Подключение к Wi-Fi</h3>
          <p className="text-xs text-white/75">Отсканируйте QR-код телефоном</p>
        </div>
      </div>

      {/* Full-width aligned QR container matching card edges cleanly */}
      <div className="my-3.5 flex w-full items-center justify-center rounded-2xl bg-white p-4 shadow-lg">
        <QRCodeSVG
          value={qrValue}
          size={240}
          level="M"
          bgColor="#ffffff"
          fgColor="#0f172a"
          className="h-auto w-full max-w-[240px]"
        />
      </div>

      <div className="mt-3.5 space-y-2 rounded-xl border border-white/10 bg-white/[0.06] px-4 py-3 text-sm">
        <div className="flex items-center justify-between gap-2">
          <span className="flex shrink-0 items-center gap-1.5 text-white/70">
            <Wifi className="h-4 w-4" /> Сеть
          </span>
          <span className="truncate font-semibold text-white" data-testid="wifi-ssid">
            {ssid}
            {hidden ? <span className="ml-1.5 text-xs font-normal text-white/60">(скрытая)</span> : null}
          </span>
        </div>
        <div className="h-px bg-white/10" />
        <div className="flex items-center justify-between gap-2">
          <span className="flex shrink-0 items-center gap-1.5 text-white/70">
            <Lock className="h-4 w-4" /> Пароль
          </span>
          <span className="truncate font-mono font-semibold text-white">{sec === 'nopass' ? 'Без пароля' : password}</span>
        </div>
        <div className="h-px bg-white/10" />
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="text-white/60">Защита</span>
          <span className="font-semibold text-white/85" data-testid="wifi-security">{SECURITY_LABEL[sec]}</span>
        </div>
      </div>
    </div>
  );
}
