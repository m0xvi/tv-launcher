import assert from 'node:assert/strict';
import { test } from 'node:test';
import { InvalidDesignerPatch, parseDesignerPatch } from '../server/designerPatch';
import { validatePropertyPatch } from '../server/db';

const guide = () => ({ id: 'root', title: 'Hotel', description: 'About', children: [{ id: 'child', title: 'Dining', description: 'Text', children: [] }] });

test('designer patch parses supported visual fields with detached nested structures', () => {
  const patch = {
    name: 'Hotel', subtitle: '', accentColor: '#aBc123', fontTheme: 'heritage', showWeather: false,
    defaultWelcomeNote: 'Welcome', checkoutChecklist: ['Keys'],
    amenities: [{ id: 'pool', icon: 'pool', title: 'Pool', subtitle: '' }],
    houseRules: [{ id: 'rule', icon: 'info', label: 'Welcome' }],
    guestGuide: [{ id: 'card', category: 'local', title: 'Museum', description: 'Art', highlight: 'Open' }],
    customGuide: [guide()],
  };
  const parsed = parseDesignerPatch(patch);
  assert.deepEqual(parsed, patch);
  validatePropertyPatch(parsed);
  parsed.customGuide![0].children[0].title = 'Edited';
  parsed.amenities![0].title = 'Edited';
  assert.equal(patch.customGuide[0].children[0].title, 'Dining');
  assert.equal(patch.amenities[0].title, 'Pool');
});

test('mixed, malformed, unsupported, nested and oversized patches fail closed', () => {
  const cases: unknown[] = [
    null, [], {}, 'text', Object.create({ name: 'x' }),
    { name: 'OK', wifiPassword: 'no' }, { name: 'OK', propertyId: 'another' },
    { tvAppearance: null }, { logoUrl: '/api/media/private' }, { defaultWelcomeImage: 'x' },
    { name: undefined }, { name: '  ' }, { name: 'x'.repeat(121) },
    { accentColor: 'red; color: red' }, { accentColor: '#fff' },
    { fontTheme: 'unknown' }, { showWeather: 1 }, { checkoutChecklist: [''] },
    { amenities: [{ id: 'x', icon: 'pool', title: 'Pool', subtitle: '', extra: 'secret' }] },
    { amenities: [{ id: 'x', icon: 'script', title: 'Pool', subtitle: '' }] },
    { houseRules: [{ id: 'x', icon: 'info', label: 'yes' }, { id: 'x', icon: 'info', label: 'other' }] },
    { guestGuide: [{ id: 'x', category: 'local', title: 'Title', description: 'OK', highlight: null }] },
    { guestGuide: Array.from({ length: 201 }, (_, i) => ({ id: `${i}`, category: 'local', title: 'T', description: '' })) },
    { customGuide: [{ ...guide(), wifiPassword: 'secret' }] },
    { customGuide: [{ ...guide(), children: [{ ...guide(), id: 'root' }] }] },
    { customGuide: [{ id: '1', title: '1', description: '', children: [{ id: '2', title: '2', description: '', children: [{ id: '3', title: '3', description: '', children: [{ id: '4', title: '4', description: '', children: [] }] }] }] }] },
    JSON.parse('{"name":"ok","__proto__":{"admin":true}}'),
    { name: 'ok', [Symbol('hidden')]: 'x' },
    Object.defineProperty({}, 'name', { enumerable: true, get: () => 'Hotel' }),
  ];
  for (const patch of cases) assert.throws(() => parseDesignerPatch(patch), InvalidDesignerPatch, JSON.stringify(patch));
});
