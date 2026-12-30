import { useEffect, useRef, useState } from 'react';
import { DesignerSessionError, loginDesigner, logoutDesigner } from '../../lib/designerSessionApi';
import { ArrowRight, ChevronLeft, LockKeyhole, LogOut, Palette, Tv } from 'lucide-react';
import { DesignerTextWorkspace } from './DesignerTextWorkspace';
import { DesignerDraftTextWorkspace } from './DesignerDraftTextWorkspace';
import { DesignerFontEditor } from './DesignerFontEditor';
import { DesignerImageEditor } from './DesignerImageEditor';
import { fetchDesignerView } from '../../lib/designerApi';
import { fetchDesignerReviewMode } from '../../lib/designerMode';
import type { DesignerPreviewView } from '../../lib/designerSamplePreview';

function ReviewDesignerWorkspace({ token, view, onUnauthorized }: { token: string; view: DesignerPreviewView; onUnauthorized: () => void }) {
  const [tab, setTab] = useState<'drafts' | 'fonts' | 'images'>('drafts'); const [fontsOpened, setFontsOpened] = useState(false); const [imagesOpened, setImagesOpened] = useState(false);
  const select = (next: 'drafts' | 'fonts' | 'images') => {
    if (next === 'fonts') setFontsOpened(true); if (next === 'images') setImagesOpened(true);
    setTab(next); window.requestAnimationFrame(() => window.dispatchEvent(new window.Event('resize')));
  };
  return <div className="designer-workspace">
    <nav className="designer-tabs" aria-label="Разделы кабинета"><button type="button" aria-pressed={tab === 'drafts'} onClick={() => select('drafts')}>Шаблоны</button><button type="button" aria-pressed={tab === 'fonts'} onClick={() => select('fonts')}>Библиотека шрифтов</button><button type="button" aria-pressed={tab === 'images'} onClick={() => select('images')}>Библиотека изображений</button></nav>
    <div hidden={tab !== 'drafts'}><DesignerDraftTextWorkspace token={token} view={view} onUnauthorized={onUnauthorized} /></div>
    <div hidden={tab !== 'fonts'}>{fontsOpened && <DesignerFontEditor token={token} view={view} onUnauthorized={onUnauthorized} libraryOnly />}</div>
    <div hidden={tab !== 'images'}>{imagesOpened && <DesignerImageEditor token={token} onUnauthorized={onUnauthorized} libraryOnly />}</div>
  </div>;
}

function ActiveDesignerWorkspace({ token, onUnauthorized }: { token: string; onUnauthorized: () => void }) {
  const [state, setState] = useState<{ mode: 'loading' | 'legacy' | 'error' } | { mode: 'review'; view: DesignerPreviewView }>({ mode: 'loading' });
  const unauthorized = useRef(onUnauthorized); unauthorized.current = onUnauthorized;
  useEffect(() => {
    const controller = new AbortController();
    void fetchDesignerReviewMode(controller.signal).then(async review => {
      if (!review) { if (!controller.signal.aborted) setState({ mode: 'legacy' }); return; }
      const view = await fetchDesignerView(token, controller.signal, () => unauthorized.current());
      if (!controller.signal.aborted) setState({ mode: 'review', view });
    }).catch(() => { if (!controller.signal.aborted) setState({ mode: 'error' }); });
    return () => controller.abort();
  }, [token]);
  if (state.mode === 'legacy') return <DesignerTextWorkspace token={token} onUnauthorized={onUnauthorized} />;
  if (state.mode === 'review') return <ReviewDesignerWorkspace token={token} view={state.view} onUnauthorized={onUnauthorized} />;
  return state.mode === 'error' ? <p role="alert">Не удалось определить режим работы дизайнера. Перезагрузите страницу и проверьте соединение.</p> : <p role="status">Загрузка…</p>;
}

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

  if (phase === 'active' && token) return <main className="designer-shell">
    <header className="designer-header">
      <div className="designer-header-inner">
        <div className="designer-brand"><span className="designer-brand-icon"><Tv size={20} /></span><div><strong>Smart Hotel TV</strong><span>Кабинет дизайнера</span></div></div>
        <div className="designer-header-actions"><span className="designer-user">{email}</span>
          {!confirmLogout ? <button className="designer-header-button" type="button" onClick={() => setConfirmLogout(true)}><LogOut size={16} />Выйти</button> : <div className="designer-logout-confirm" role="alert">
            <span>Несохранённые изменения будут потеряны. Выйти?</span>
            <button type="button" onClick={signOut}>Подтвердить выход</button>
            <button type="button" onClick={() => setConfirmLogout(false)}>Остаться</button>
          </div>}
        </div>
      </div>
    </header>
    <ActiveDesignerWorkspace key={token} token={token} onUnauthorized={() => unauthorized(token)} />
  </main>;
  if (phase === 'signingOut') return <main className="designer-auth"><div className="designer-auth-card"><p role="status">Завершение сеанса…</p></div></main>;
  if (phase === 'logoutFailed') return <main className="designer-auth"><div className="designer-auth-card designer-controls">
    <p role="alert">{notice}</p>
    <button type="button" onClick={() => void revoke()}>Повторить выход</button>
    <button type="button" onClick={() => { pendingLogout.current = null; setNotice('Отзыв предыдущей сессии не подтверждён.'); setPhase('signedOut'); }}>Продолжить без подтверждения</button>
  </div></main>;
  return <main className="designer-auth">
    <div className="designer-auth-card">
      <div className="designer-auth-brand"><span className="designer-brand-icon"><Tv size={22} /></span><div><strong>Smart Hotel TV</strong><span>Управление оформлением</span></div></div>
      <div className="designer-auth-heading"><span className="designer-eyebrow"><Palette size={14} /> КАБИНЕТ ДИЗАЙНЕРА</span><h1>Рады вас видеть</h1><p>Войдите, чтобы настроить оформление экранов вашего объекта.</p><p className="designer-pilot-note">Пилотная версия · режим сохранения зависит от настроек сервера.</p>{typeof window !== 'undefined' && window.location.protocol !== 'https:' && <p className="designer-security-note" role="note">Незащищённое соединение HTTP: пароль передаётся открытым текстом и может быть перехвачен. Не используйте реальные пароли; для работы настройте HTTPS.</p>}</div>
      {notice && <p className="designer-notice designer-notice-error" role="alert">{notice}</p>}
      <form className="designer-controls designer-auth-form" onSubmit={event => void signIn(event)}>
        <fieldset disabled={phase === 'signingIn'}>
          <label>Электронная почта <input aria-label="Адрес электронной почты" type="email" autoComplete="username" placeholder="name@example.com" maxLength={254} value={email} onChange={event => setEmail(event.target.value)} required /></label>
          <label>Пароль <span className="designer-password"><LockKeyhole size={16} /><input aria-label="Пароль" type="password" autoComplete="current-password" placeholder="Введите пароль" maxLength={256} ref={password} required /></span></label>
          <button className="designer-primary designer-login-button" type="submit">{phase === 'signingIn' ? 'Вход…' : 'Войти в кабинет'} <ArrowRight size={17} /></button>
        </fieldset>
      </form>
      <a href="/admin" className="designer-back-link"><ChevronLeft size={15} /> Вход для администратора</a>
    </div>
    <p className="designer-auth-footer">SMART HOTEL TV · КАБИНЕТ ДИЗАЙНЕРА</p>
  </main>;
}
