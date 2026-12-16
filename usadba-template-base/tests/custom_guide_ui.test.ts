import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CustomGuideEditor } from '../src/components/admin/CustomGuideEditor';
import { GuestGuideModal } from '../src/components/tv/GuestGuideModal';
import type { Property } from '../server/types';

test('admin editor renders sections, subsections and cards without replacing existing data', () => {
  const markup = renderToStaticMarkup(createElement(CustomGuideEditor, {
    nodes: [{ id: 's', title: 'Отдых', description: 'Текст', children: [
      { id: 'n', title: 'Парк', description: '', children: [
        { id: 'c', title: 'Часы', description: 'Спросите', children: [] },
      ] },
    ] }],
    onChange: () => {},
  }));
  assert.match(markup, /Отдых/);
  assert.match(markup, /Парк/);
  assert.match(markup, /Часы/);
  assert.match(markup, /Добавить раздел/);
});

test('guest guide exposes the custom sections entry alongside existing tabs', () => {
  const property = { name: 'Отель', guestGuide: [], customGuide: [], defaultWelcomeImage: '' } as unknown as Property;
  const markup = renderToStaticMarkup(createElement(GuestGuideModal, {
    open: true, onClose: () => {}, property, roomId: 'r', effectiveWifi: { ssid: '', password: '', security: 'nopass', hidden: false },
  }));
  assert.match(markup, /Разделы/);
  assert.match(markup, /Ресторан/);
});
