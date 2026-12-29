import { useEffect, useRef, useState } from 'react';
import type { Property, User } from '../../../server/types';
import { createDesignerPilotAccount, listDesignerPilotAccounts, revokeDesignerPilotAccount, type DesignerPilotAccount } from '../../lib/api';

/** Pilot-only UI; server-side authorization remains mandatory. */
export function DesignerPilotAccounts({ currentUser, properties }: { currentUser: User; properties: Property[] }) {
  const allowed = currentUser.role === 'super_admin' ? properties : properties.filter(item => item.id === currentUser.propertyId);
  const [propertyId, setPropertyId] = useState(currentUser.propertyId || allowed[0]?.id || '');
  const allowedScope = allowed.some(item => item.id === propertyId);
  const [name, setName] = useState(''); const [email, setEmail] = useState('');
  const [accounts, setAccounts] = useState<DesignerPilotAccount[]>([]);
  const [revision, setRevision] = useState(0); const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(''); const [confirm, setConfirm] = useState<string | null>(null);
  const password = useRef<HTMLInputElement>(null); const alive = useRef(false); const scope = useRef(propertyId); scope.current = propertyId;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    const controller = new AbortController(); setAccounts([]); setConfirm(null);
    if (propertyId && allowedScope) {
      void listDesignerPilotAccounts(propertyId, controller.signal).then(items => {
        if (!controller.signal.aborted) setAccounts(items);
      }).catch(() => { if (!controller.signal.aborted) setNotice('Не удалось загрузить дизайнеров.'); });
    }
    return () => controller.abort();
  }, [propertyId, revision, allowedScope, currentUser.id]); // The server also verifies scope on every request.
  async function create(event: React.FormEvent) {
    event.preventDefault(); if (busy || !propertyId || !allowed.some(item => item.id === propertyId)) return;
    const value = password.current?.value ?? ''; if (password.current) password.current.value = '';
    const selected = propertyId; setBusy(true); setNotice('');
    try {
      await createDesignerPilotAccount(selected, { name: name.trim(), email: email.trim(), password: value });
      if (alive.current && scope.current === selected) { setName(''); setEmail(''); setNotice('Дизайнер создан.'); setRevision(value => value + 1); }
    } catch { if (alive.current && scope.current === selected) setNotice('Не удалось подтвердить создание. Проверьте список перед повтором.'); }
    finally { if (alive.current) setBusy(false); }
  }
  async function revoke(id: string) {
    if (busy || !propertyId) return;
    const selected = propertyId; setBusy(true); setNotice('');
    try {
      await revokeDesignerPilotAccount(selected, id);
      if (alive.current && scope.current === selected) { setNotice('Доступ дизайнера отключён.'); setConfirm(null); setRevision(value => value + 1); }
    } catch { if (alive.current && scope.current === selected) setNotice('Не удалось подтвердить отключение. Проверьте список перед повтором.'); }
    finally { if (alive.current) setBusy(false); }
  }
  return <section aria-label="Управление дизайнерами" className="space-y-3 rounded-2xl border border-amber-400/30 p-5">
    <h3 className="font-semibold">Дизайнеры — пилот</h3>
    <p className="text-xs text-white/60">Создавайте только тестовые учётные записи до проверки серверного запуска.</p>
    <fieldset disabled={busy} className="space-y-3">
      <label>Объект <select aria-label="Объект дизайнера" value={propertyId} onChange={event => { setNotice(''); setPropertyId(event.target.value); }} className="bg-neutral-900">
        <option value="">Выберите объект</option>{allowed.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <form onSubmit={event => void create(event)} className="flex flex-wrap gap-2">
        <input aria-label="Имя дизайнера" value={name} onChange={event => setName(event.target.value)} required maxLength={120} placeholder="Имя" className="bg-neutral-900" />
        <input aria-label="Почта дизайнера" value={email} onChange={event => setEmail(event.target.value)} type="email" required maxLength={254} placeholder="Email" className="bg-neutral-900" />
        <input aria-label="Пароль дизайнера" type="password" ref={password} required maxLength={256} autoComplete="new-password" placeholder="Пароль" className="bg-neutral-900" />
        <button type="submit" disabled={!propertyId}>Создать дизайнера</button>
      </form>
      <button type="button" onClick={() => { setNotice(''); setRevision(value => value + 1); }} disabled={!allowedScope}>Обновить список</button>
      <ul>{(allowedScope ? accounts : []).map(account => <li key={account.id} className="flex gap-2 py-1">
        <span>{account.name} — {account.email} ({account.active ? 'активен' : 'отключён'})</span>
        {account.active && (confirm === account.id ? <><button type="button" onClick={() => void revoke(account.id)}>Подтвердить отключение</button><button type="button" onClick={() => setConfirm(null)}>Отмена</button></> : <button type="button" onClick={() => setConfirm(account.id)}>Отключить</button>)}
      </li>)}</ul>
    </fieldset>
    {notice && <p role="status">{notice}</p>}
  </section>;
}
