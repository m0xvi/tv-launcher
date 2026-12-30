import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { DesignerDraftTextWorkspace } from '../src/components/admin/DesignerDraftTextWorkspace';
import type { DesignerPreviewView } from '../src/lib/designerSamplePreview';

const view: DesignerPreviewView = { id: 'hotel-a', name: 'Hotel A', subtitle: 'Original', locationLabel: 'Town', logoText: 'A', accentColor: '#123456', fontTheme: 'heritage', tvAppearance: null, defaultWelcomeNote: 'Welcome', farewellMessage: '', checkoutChecklist: [], amenities: [], houseRules: [], guestGuide: [], customGuide: [], showWeather: true, showAmenities: true, showHouseRules: true };
const id = 'draft-01234567-89ab-cdef-0123-456789abcdef';
test('designer text workflow saves and submits drafts without calling live settings', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true }); const win = dom.window;
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT', 'fetch'] as const;
  const old = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const calls: Array<{ url: string; method: string; body?: any }> = []; let conflict = false;
  const fetchMock = async (url: string, options: RequestInit) => {
    const method = options.method ?? 'GET'; const body = options.body ? JSON.parse(String(options.body)) : undefined; calls.push({ url, method, body });
    const draft = { id, propertyId: 'hotel-a', name: body?.name ?? 'Осень', status: 'draft', revision: 1, updatedAt: 'now', content: body?.content ?? { name: 'Новый отель', subtitle: 'Original', defaultWelcomeNote: 'Welcome' }, baseline: { name: 'Hotel A', subtitle: 'Original', defaultWelcomeNote: 'Welcome' }, visual: { scenes: {}, fonts: {}, images: {} } };
    if (url === '/api/designer/fonts' && method === 'GET') return new Response(JSON.stringify({ fonts: [], selection: { body: null, display: null } }), { status: 200 });
    if (url === '/api/designer/published-scenes' && method === 'GET') return new Response(JSON.stringify({ enabled: false, scenes: {} }), { status: 200 });
    if (url.startsWith('/api/designer/images/') && method === 'GET') return new Response(JSON.stringify({ images: [] }), { status: 200 });
    if (url.startsWith('/api/designer/selection/') && method === 'GET') return new Response(JSON.stringify({ selection: { kind: 'none' } }), { status: 200 });
    if (method === 'GET') return new Response(JSON.stringify({ drafts: [] }), { status: 200 });
    if (conflict) return new Response('{}', { status: 409 });
    if (url.endsWith('/submit')) return new Response(JSON.stringify({ ...draft, status: 'submitted', revision: 2 }), { status: 200 });
    return new Response(JSON.stringify(draft), { status: 201 });
  };
  Object.defineProperties(globalThis, { window: { value: win, configurable: true }, document: { value: win.document, configurable: true }, navigator: { value: win.navigator, configurable: true }, HTMLElement: { value: win.HTMLElement, configurable: true }, IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true }, fetch: { value: fetchMock, configurable: true } });
  win.confirm = () => true;
  const { createRoot } = await import('react-dom/client'); const root = createRoot(win.document.getElementById('root')!);
  const input = (label: string) => win.document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  const set = async (node: HTMLInputElement, value: string) => act(async () => { Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')!.set!.call(node, value); node.dispatchEvent(new win.Event('input', { bubbles: true })); });
  const button = (name: string) => [...win.document.querySelectorAll('button')].find(b => b.textContent === name)!;
  try {
    await act(async () => root.render(createElement(MemoryRouter, null, createElement(DesignerDraftTextWorkspace, { token: 'synthetic', view }))));
    await set(input('Название шаблона'), 'Осень'); await set(input('Название отеля'), 'Новый отель');
    assert.match(win.document.querySelector('[aria-label="Образец главного экрана"]')!.textContent!, /Новый отель/);
    conflict = true; await act(async () => button('Сохранить черновик').click()); assert.equal(input('Название отеля').value, 'Новый отель'); assert.match(win.document.body.textContent!, /правки остаются/);
    conflict = false; await act(async () => button('Сохранить черновик').click());
    assert.deepEqual(calls.findLast(call => call.method === 'POST' && call.url === '/api/designer/drafts')?.body, { name: 'Осень', content: { name: 'Новый отель', subtitle: 'Original', defaultWelcomeNote: 'Welcome' } });
    assert.match(win.document.body.textContent!, /На телевизорах ничего не изменилось/);
    await act(async () => button('Отправить на рассмотрение').click());
    assert.equal(calls.at(-1)?.url, `/api/designer/drafts/${id}/submit`); assert.deepEqual(calls.at(-1)?.body, { revision: 1 });
    assert.equal(win.document.querySelector('fieldset')!.disabled, true); assert.ok(calls.every(call => call.url.startsWith('/api/designer/drafts') || (call.method === 'GET' && (call.url === '/api/designer/fonts' || call.url === '/api/designer/published-scenes' || call.url.startsWith('/api/designer/images/') || call.url.startsWith('/api/designer/selection/')))));
  } finally { await act(async () => root.unmount()); for (const [name, descriptor] of old) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name); } win.close(); }
});
