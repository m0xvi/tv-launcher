import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { listDesignerDraftReviews, reviewDesignerDraft } from '../src/lib/designerDraftReviewApi';

test('review client scopes requests, sends revision and rejects malformed responses', async () => {
  const dom = new JSDOM('', { url: 'http://localhost/' });
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage'); const originalFetch = globalThis.fetch;
  Object.defineProperty(globalThis, 'localStorage', { value: dom.window.localStorage, configurable: true });
  const id = 'draft-01234567-89ab-cdef-0123-456789abcdef';
  const draft = { id, name: 'Тест', status: 'submitted', revision: 1, updatedAt: 'now', content: { name: 'Новый' }, baseline: { name: 'Старый' }, visual: { scenes: {}, fonts: {}, images: {} } };
  let response: unknown = { drafts: [draft] }; const calls: Array<{ url: string; init: RequestInit }> = [];
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => { calls.push({ url: String(url), init: init! }); return new Response(JSON.stringify(response), { status: 200 }); }) as typeof fetch;
  try {
    dom.window.localStorage.setItem('smart_hotel_tv_auth_token', 'synthetic-token'); const signal = new AbortController().signal;
    assert.equal((await listDesignerDraftReviews('hotel/a', signal))[0].id, id);
    assert.equal(calls[0].url, '/api/admin/properties/hotel%2Fa/designer-drafts');
    assert.equal((calls[0].init.headers as Record<string, string>).Authorization, 'Bearer synthetic-token');
    response = { draft: { ...draft, status: 'approved', revision: 2 }, liveUpdate: 'requested' };
    assert.equal((await reviewDesignerDraft('hotel/a', id, 1, 'approve', signal)).draft.revision, 2);
    assert.equal(calls[1].url, `/api/admin/properties/hotel%2Fa/designer-drafts/${id}/approve`); assert.equal(calls[1].init.body, '{"revision":1}');
    response = { drafts: [{ ...draft, visual: null }] }; await assert.rejects(listDesignerDraftReviews('hotel/a', signal));
    await assert.rejects(reviewDesignerDraft('hotel/a', '../bad', 1, 'approve', signal)); assert.equal(calls.length, 3);
  } finally { globalThis.fetch = originalFetch; if (previous) Object.defineProperty(globalThis, 'localStorage', previous); else Reflect.deleteProperty(globalThis, 'localStorage'); dom.window.close(); }
});
