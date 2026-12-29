import { useEffect, useState } from 'react';
import { ShieldCheck, Trash2, UserPlus } from 'lucide-react';
import type { Property, User, UserRole } from '../../../server/types';
import { createUserApi, deleteUserApi, createDesignerPilotAccount, listDesignerPilotAccounts, revokeDesignerPilotAccount, type DesignerPilotAccount } from '../../lib/api';

type StaffRole = UserRole | 'designer';
type ScopedDesigner = DesignerPilotAccount & { propertyId: string };

interface StaffManagementPanelProps {
  currentUser: User;
  users: User[];
  properties: Property[];
  onUpdated: (msg: string) => void;
  designerPilotUi?: boolean;
}

export function StaffManagementPanel({ currentUser, users, properties, onUpdated, designerPilotUi = false }: StaffManagementPanelProps) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<StaffRole>('receptionist');
  const [propertyId, setPropertyId] = useState(currentUser.propertyId || properties[0]?.id || '');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [designers, setDesigners] = useState<ScopedDesigner[]>([]);
  const [designerLoadError, setDesignerLoadError] = useState(false);
  const [designerRevision, setDesignerRevision] = useState(0);
  const [confirmDesigner, setConfirmDesigner] = useState<string | null>(null);
  const [revokingDesigner, setRevokingDesigner] = useState(false);
  const allowedProperties = currentUser.role === 'super_admin' ? properties : properties.filter(property => property.id === currentUser.propertyId);
  const propertyIds = JSON.stringify(allowedProperties.map(property => property.id));

  useEffect(() => {
    if (!designerPilotUi) setRole(current => current === 'designer' ? 'receptionist' : current);
  }, [designerPilotUi]);

  useEffect(() => {
    const allowed: string[] = JSON.parse(propertyIds);
    setPropertyId(current => allowed.includes(current) ? current : allowed[0] || '');
  }, [propertyIds]);

  useEffect(() => {
    setDesigners([]); setDesignerLoadError(false); setConfirmDesigner(null);
    if (!designerPilotUi) return;
    const controller = new AbortController();
    const allowed: string[] = JSON.parse(propertyIds);
    Promise.all(allowed.map(async id => (await listDesignerPilotAccounts(id, controller.signal))
      .map(account => ({ ...account, propertyId: id }))))
      .then(groups => { if (!controller.signal.aborted) setDesigners(groups.flat()); })
      .catch(() => { if (!controller.signal.aborted) setDesignerLoadError(true); });
    return () => controller.abort();
  }, [designerPilotUi, currentUser.id, propertyIds, designerRevision]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true); setError(null);
    try {
      if (role === 'designer') {
        if (!designerPilotUi || !allowedProperties.some(property => property.id === propertyId)) {
          throw new Error('Выберите доступный объект для дизайнера.');
        }
        const submittedPassword = password;
        setPassword('');
        await createDesignerPilotAccount(propertyId, { name: name.trim(), email: email.trim(), password: submittedPassword });
        setDesignerRevision(value => value + 1);
      } else {
        await createUserApi({ name, email, password, role, propertyId: role === 'super_admin' ? null : propertyId || null });
      }
      setName(''); setEmail(''); setPassword('');
      onUpdated(`Сотрудник ${email} добавлен`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось добавить сотрудника.');
      if (role === 'designer') setDesignerRevision(value => value + 1);
    } finally { setSubmitting(false); }
  }

  async function handleDelete(user: User) {
    try {
      await deleteUserApi(user.id);
      onUpdated(`Сотрудник ${user.email} удалён`);
    } catch (err) { setError(err instanceof Error ? err.message : 'Не удалось удалить сотрудника.'); }
  }

  async function handleRevokeDesigner(designer: ScopedDesigner) {
    if (revokingDesigner || !designerPilotUi || !allowedProperties.some(property => property.id === designer.propertyId)) return;
    setRevokingDesigner(true); setError(null);
    try {
      await revokeDesignerPilotAccount(designer.propertyId, designer.id);
      setConfirmDesigner(null); setDesignerRevision(value => value + 1);
      onUpdated('Доступ дизайнера отключён');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось отключить дизайнера.');
      setDesignerRevision(value => value + 1);
    } finally { setRevokingDesigner(false); }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold">Сотрудники и права доступа</h2>
        <p className="text-xs text-white/60">Управляйте сотрудниками и их доступом к объектам.</p>
      </div>
      <form onSubmit={handleCreate} className="rounded-2xl border border-white/12 bg-white/[0.03] p-5 space-y-4">
        <div className="flex items-center gap-2 text-amber-300">
          <UserPlus className="h-4 w-4" />
          <h3 className="text-sm font-semibold text-white">Добавить сотрудника</h3>
        </div>
        {error && <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">{error}</div>}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <input required maxLength={120} aria-label="Имя сотрудника" placeholder="Имя" value={name} onChange={e => setName(e.target.value)} className="rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white" />
          <input required maxLength={254} type="email" aria-label="Почта сотрудника" placeholder="Email" value={email} onChange={e => setEmail(e.target.value)} className="rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white" />
          <input required type="password" minLength={role === 'designer' ? 12 : 6} maxLength={256} aria-label="Пароль сотрудника" placeholder={role === 'designer' ? 'Пароль (12+ символов)' : 'Пароль (6+ символов)'} value={password} onChange={e => setPassword(e.target.value)} className="rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white" />
          <select value={role} aria-label="Роль сотрудника" onChange={e => setRole(e.target.value as StaffRole)} className="rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white">
            <option value="receptionist">Администратор ресепшена</option>
            <option value="manager">Управляющий объектом</option>
            {designerPilotUi && <option value="designer">Дизайнер</option>}
            {currentUser.role === 'super_admin' && <option value="super_admin">Суперадминистратор</option>}
          </select>
          {role !== 'super_admin' && currentUser.role === 'super_admin' ? (
            <select required aria-label="Объект сотрудника" value={propertyId} onChange={e => setPropertyId(e.target.value)} className="rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white">
              <option value="">Выберите объект</option>
              {allowedProperties.map(property => <option key={property.id} value={property.id}>{property.name}</option>)}
            </select>
          ) : (
            <button type="submit" disabled={submitting} className="rounded-xl bg-amber-400 px-4 py-2 text-sm font-semibold text-neutral-950 hover:bg-amber-300">{submitting ? 'Добавление...' : 'Добавить сотрудника'}</button>
          )}
        </div>
        {role === 'designer' && currentUser.role !== 'super_admin' && <p className="text-xs text-white/60">Объект дизайнера: {allowedProperties.find(property => property.id === propertyId)?.name || 'недоступен'}</p>}
        {role !== 'super_admin' && currentUser.role === 'super_admin' && (
          <div className="flex justify-end"><button type="submit" disabled={submitting} className="rounded-xl bg-amber-400 px-5 py-2 text-sm font-semibold text-neutral-950 hover:bg-amber-300">{submitting ? 'Добавление...' : 'Добавить сотрудника'}</button></div>
        )}
      </form>
      {designerLoadError && <p role="alert" className="text-sm text-rose-200">Не удалось загрузить дизайнеров. <button type="button" onClick={() => setDesignerRevision(value => value + 1)}>Повторить</button></p>}
      <div className="overflow-hidden rounded-2xl border border-white/12 bg-white/[0.03]">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-white/10 bg-white/[0.03] text-xs uppercase text-white/55"><tr><th className="px-4 py-3">Имя</th><th className="px-4 py-3">Email</th><th className="px-4 py-3">Роль</th><th className="px-4 py-3">Доступ к объектам</th><th className="px-4 py-3 text-right">Действия</th></tr></thead>
          <tbody className="divide-y divide-white/8">
            {users.filter(user => String(user.role) !== 'designer').map(user => {
              const property = properties.find(p => p.id === user.propertyId);
              return <tr key={user.id} className="hover:bg-white/[0.02]">
                <td className="px-4 py-3 font-medium text-white">{user.name}</td>
                <td className="px-4 py-3 font-mono text-xs text-white/75">{user.email}</td>
                <td className="px-4 py-3"><span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold uppercase text-amber-200"><ShieldCheck className="h-3 w-3" />{user.role.replace('_', ' ')}</span></td>
                <td className="px-4 py-3 text-xs text-white/65">{user.role === 'super_admin' ? 'Все объекты' : property?.name || user.propertyId}</td>
                <td className="px-4 py-3 text-right">{user.id !== currentUser.id ? <button type="button" onClick={() => void handleDelete(user)} className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1 text-xs text-rose-200 hover:bg-rose-500/20"><Trash2 className="h-3 w-3" /> Удалить</button> : <span className="text-xs text-white/40">Вы</span>}</td>
              </tr>;
            })}
            {designerPilotUi && designers.filter(designer => allowedProperties.some(property => property.id === designer.propertyId)).map(designer => <tr key={`designer-${designer.id}`} className="hover:bg-white/[0.02]">
              <td className="px-4 py-3 font-medium text-white">{designer.name}</td>
              <td className="px-4 py-3 font-mono text-xs text-white/75">{designer.email}</td>
              <td className="px-4 py-3 text-amber-200">Дизайнер {designer.active ? '' : '(отключён)'}</td>
              <td className="px-4 py-3 text-xs text-white/65">{properties.find(p => p.id === designer.propertyId)?.name || designer.propertyId}</td>
              <td className="px-4 py-3 text-right">{designer.active && (confirmDesigner === designer.id ? <span className="inline-flex gap-2"><button type="button" disabled={revokingDesigner} onClick={() => void handleRevokeDesigner(designer)}>Подтвердить отключение</button><button type="button" disabled={revokingDesigner} onClick={() => setConfirmDesigner(null)}>Отмена</button></span> : <button type="button" onClick={() => setConfirmDesigner(designer.id)} className="text-rose-200">Отключить</button>)}</td>
            </tr>)}
          </tbody>
        </table>
      </div>
    </div>
  );
}
