import { useEffect, useRef, useState } from 'react';
import { DesignerSessionError, loginDesigner, logoutDesigner } from '../../lib/designerSessionApi';
import { DesignerTextWorkspace } from './DesignerTextWorkspace';

type Phase = 'signedOut' | 'signingIn' | 'active' | 'signingOut' | 'logoutFailed';
const TIMEOUT_MS = 10_000;
function bounded<T>(controller: AbortController, action: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => controller.abort(), TIMEOUT_MS);
    const finish = () => { window.clearTimeout(timer); controller.signal.removeEventListener('abort', aborted); };
    const aborted = () => { finish(); reject(new Error('Request interrupted')); };
    controller.signal.addEventListener('abort', aborted, { once: true });
    Promise.resolve().then(action).then(value => { finish(); resolve(value); }, error => { finish(); reject(error); });
  });
}

/** Pilot UI; the app exposes it only when explicitly built with the pilot UI option. */
export function DesignerSessionWorkspace() {
  const [phase, setPhase] = useState<Phase>('signedOut');
  const [email, setEmail] = useState(''); const [token, setToken] = useState<string | null>(null);
  const [notice, setNotice] = useState(''); const [confirmLogout, setConfirmLogout] = useState(false);
  const password = useRef<HTMLInputElement>(null); const current = useRef<string | null>(null);
  const pendingLogout = useRef<string | null>(null); const busy = useRef(false);
  const alive = useRef(false); const request = useRef<AbortController | null>(null);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; request.current?.abort(); current.current = null; pendingLogout.current = null; };
  }, []);

  async function signIn(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy.current || phase !== 'signedOut') return;
    const value = password.current?.value ?? ''; if (password.current) password.current.value = '';
    const address = email.trim();
    if (!address || address.length > 254 || !value || value.length > 256) { setNotice('Укажите адрес и пароль.'); return; }
    busy.current = true; setPhase('signingIn'); setNotice('');
    const controller = new AbortController(); request.current = controller;
    try {
      const next = await bounded(controller, () => loginDesigner(address, value, controller.signal));
      if (!alive.current || controller.signal.aborted) return;
      current.current = next; setToken(next); setPhase('active');
    } catch (error) {
      if (!alive.current) return;
      setPhase('signedOut');
      setNotice(error instanceof DesignerSessionError && error.status === 429
        ? 'Слишком много попыток. Подождите и попробуйте снова.'
        : 'Не удалось подтвердить вход. Проверьте данные или попробуйте позже.');
    } finally {
      if (request.current === controller) request.current = null; busy.current = false;
    }
  }

  async function revoke() {
    const value = pendingLogout.current;
    if (!value || busy.current) return;
    busy.current = true; setPhase('signingOut'); setNotice('');
    const controller = new AbortController(); request.current = controller;
    try {
      await bounded(controller, () => logoutDesigner(value, controller.signal));
      if (!alive.current || controller.signal.aborted) return;
      pendingLogout.current = null; setPhase('signedOut'); setNotice('Вы вышли.');
    } catch {
      if (!alive.current) return;
      setPhase('logoutFailed'); setNotice('Данные закрыты, но отзыв сессии на сервере не подтверждён. Повторите выход или продолжите без подтверждения.');
    } finally {
      if (request.current === controller) request.current = null; busy.current = false;
    }
  }
  function signOut() {
    const value = current.current; if (!value || busy.current) return;
    current.current = null; setToken(null); setConfirmLogout(false);
    pendingLogout.current = value; void revoke();
  }
  function unauthorized(expected: string) {
    if (current.current !== expected) return;
    current.current = null; setToken(null); setPhase('signedOut'); setConfirmLogout(false);
    setNotice('Доступ больше не подтверждён; отзыв сессии на сервере не подтверждён. Несохранённые изменения закрыты; последняя операция могла уже сохраниться.');
  }

  if (phase === 'active' && token) return <main>
    <h1>Рабочее пространство дизайнера</h1>
    {!confirmLogout ? <button type="button" onClick={() => setConfirmLogout(true)}>Выйти</button> : <div role="alert">
      <p>Несохранённые изменения будут потеряны. Выйти?</p>
      <button type="button" onClick={signOut}>Подтвердить выход</button>
      <button type="button" onClick={() => setConfirmLogout(false)}>Остаться</button>
    </div>}
    <DesignerTextWorkspace key={token} token={token} onUnauthorized={() => unauthorized(token)} />
  </main>;
  if (phase === 'signingOut') return <main><p role="status">Завершение сеанса…</p></main>;
  if (phase === 'logoutFailed') return <main>
    <p role="alert">{notice}</p>
    <button type="button" onClick={() => void revoke()}>Повторить выход</button>
    <button type="button" onClick={() => { pendingLogout.current = null; setNotice('Отзыв предыдущей сессии не подтверждён.'); setPhase('signedOut'); }}>Продолжить без подтверждения</button>
  </main>;
  return <main>
    <h1>Вход для дизайнера</h1>
    <form onSubmit={event => void signIn(event)}>
      <fieldset disabled={phase === 'signingIn'}>
        <label>Адрес электронной почты <input aria-label="Адрес электронной почты" type="email" autoComplete="username" maxLength={254} value={email} onChange={event => setEmail(event.target.value)} required /></label>
        <label>Пароль <input aria-label="Пароль" type="password" autoComplete="current-password" maxLength={256} ref={password} required /></label>
        <button type="submit">{phase === 'signingIn' ? 'Вход…' : 'Войти'}</button>
      </fieldset>
    </form>
    {notice && <p role="alert">{notice}</p>}
  </main>;
}
