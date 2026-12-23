import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { MonitorSmartphone, RefreshCw } from 'lucide-react';
import { checkPairingApi, findPairedRoom, initPairingApi, saveDeviceToken, TvAccessError } from '../../lib/api';
import { startPairingFlow } from '../../lib/pairingFlow';

export function PairingScreen() {
  const navigate = useNavigate();
  const [code, setCode] = useState<string>('');
  const [status, setStatus] = useState('Generating pairing code...');

  useEffect(() => startPairingFlow({
    findRoom: findPairedRoom,
    init: initPairingApi,
    poll: checkPairingApi,
    onCode: setCode,
    onRoom: (roomId, token) => {
      if (token) saveDeviceToken(roomId, token);
      navigate(`/tv/${encodeURIComponent(roomId)}`, { replace: true });
    },
    onRetry: () => setStatus('Нет связи с сервером. Повторяем попытку…'),
    onWaiting: () => setStatus('Ожидание привязки номера в админке…'),
    isExpired: (error) => error instanceof TvAccessError && error.status === 404,
    schedule: (fn, ms) => setTimeout(fn, ms),
    cancel: (timer) => clearTimeout(timer),
  }), [navigate]);

  return (
    <div className="flex h-screen w-screen flex-col items-center justify-center bg-[#172019] p-8 text-center text-white">
      <div className="max-w-xl rounded-md border border-[#d5b77e]/40 bg-[#1c2a20] p-10 shadow-2xl backdrop-blur-xl">
        <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-md bg-amber-500/15 text-amber-300">
          <MonitorSmartphone className="h-7 w-7" />
        </div>
        <p className="text-xs font-semibold uppercase tracking-[0.25em] text-amber-300">
          Smart Hotel TV · Device Setup
        </p>
        <h1 className="mt-2 font-serif text-3xl font-semibold">Pair this TV or Mini PC</h1>
        <p className="mt-2 text-sm text-white/70">
          Open the Front-Desk Admin Dashboard on any computer or phone, enter this code under{' '}
          <strong className="text-white">Pair a Smart TV or Mini PC</strong>, and assign a room:
        </p>

        <div className="my-8 rounded-md border border-amber-400/30 bg-black/50 px-8 py-6 font-mono text-5xl font-bold tracking-[0.25em] text-amber-300 shadow-inner">
          {code || '--- ---'}
        </div>

        <div className="flex items-center justify-center gap-2 text-xs text-white/60">
          <RefreshCw className="h-3.5 w-3.5 animate-spin text-amber-300" />
          <span>{status}</span>
        </div>
      </div>
    </div>
  );
}
