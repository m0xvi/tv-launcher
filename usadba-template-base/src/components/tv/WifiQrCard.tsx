import { Wifi } from 'lucide-react';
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
  WPA: 'WPA/WPA2', WPA3: 'WPA3', WEP: 'WEP', nopass: 'Без пароля',
};

export function WifiQrCard({ ssid, password, security, hidden = false }: WifiQrCardProps) {
  const qrValue = formatWifiQrString(ssid, password, security, hidden);
  const sec: WifiSecurity = security || (password ? 'WPA' : 'nopass');

  return (
    <div className="w-full border border-[#d5b77e]/50 bg-[#172019]/90 p-5 text-[#f4ecdf] shadow-xl backdrop-blur-md lg:p-6">
      <div className="flex items-center justify-between gap-4 border-b border-[#d5b77e]/30 pb-4">
        <div>
          <p className="text-xs uppercase tracking-[.2em] text-[#d5b77e]">Для гостей · Wi-Fi</p>
          <h3 className="mt-1 font-serif text-2xl font-normal">Подключение к Wi-Fi</h3>
        </div>
        <Wifi className="h-6 w-6 shrink-0 text-[#d5b77e]" strokeWidth={1.5} />
      </div>
      <div className="mt-5 flex items-center gap-5">
        <div className="shrink-0 bg-[#f9f6ee] p-2.5">
          <QRCodeSVG value={qrValue} size={144} level="M" bgColor="#f9f6ee" fgColor="#172019" className="h-[112px] w-[112px] lg:h-[144px] lg:w-[144px]" />
        </div>
        <div className="min-w-0 flex-1 space-y-3">
          <div>
            <p className="text-xs uppercase tracking-[.14em] text-[#d5b77e]">Сеть</p>
            <p className="break-words text-base font-semibold" data-testid="wifi-ssid">{ssid}{hidden ? ' (скрытая)' : ''}</p>
          </div>
          <div>
            <p className="text-xs uppercase tracking-[.14em] text-[#d5b77e]">Пароль</p>
            <p className="break-all text-base font-semibold">{sec === 'nopass' ? 'Без пароля' : password}</p>
          </div>
          <p className="text-xs text-[#f4ecdf]/65" data-testid="wifi-security">{SECURITY_LABEL[sec]}</p>
        </div>
      </div>
      <p className="mt-4 border-t border-[#d5b77e]/25 pt-3 text-sm text-[#f4ecdf]/75">Наведите камеру телефона на QR-код</p>
    </div>
  );
}
