import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Property } from '../server/types';
import { projectDesignerView } from '../server/designerView';

function sample(): Property {
  return {
    id: 'hotel-a', name: 'Hotel A', subtitle: 'Welcome', locationLabel: 'Town', type: 'hotel', logoText: 'HA',
    logoUrl: '/api/media/private?signature=private-secret', latitude: 1, longitude: 2, timezone: 'UTC',
    defaultCheckoutTime: '11:00', wifiSsid: 'secret-ssid', wifiPassword: 'secret-wifi', wifiSecurity: 'WPA',
    wifiHidden: true, guideInactivitySeconds: 50, whatsappContact: 'secret-contact', accentColor: '#123456',
    showWifi: true, showContact: true, showWeather: true, showAmenities: false, showHouseRules: true,
    defaultWelcomeImage: '/api/media/secret-welcome', defaultCheckoutImage: '/api/media/secret-checkout',
    defaultWelcomeNote: 'Welcome', checkoutChecklist: ['Keys'], farewellMessage: 'Goodbye', quietHours: 'secret-hours',
    amenities: [{ id: 'am', icon: 'pool', title: 'Pool', subtitle: 'Open', wifiPassword: 'secret-nested' } as Property['amenities'][number]],
    houseRules: [{ id: 'rule', icon: 'info', label: 'Enjoy', hidden: 'secret-rule' } as Property['houseRules'][number]],
    guestGuide: [{ id: 'guide', category: 'local', title: 'Museum', description: 'Visit', highlight: 'Art', privateData: 'secret-guide' } as Property['guestGuide'][number]],
    customGuide: [{ id: 'one', title: 'One', description: '', children: [{ id: 'two', title: 'Two', description: '', children: [{ id: 'three', title: 'Three', description: '', children: [{ id: 'four', title: 'secret-too-deep', description: '', children: [] }] }] }], extra: 'secret-custom' } as Property['customGuide'] extends (infer T)[] | undefined ? T : never],
    guestAppPackages: ['secret.package'], archivedAt: 'secret-date', archivedBy: 'secret-admin',
    tvAppearance: { version: 1, elements: { heading: { fontSize: 48 } }, ornamentStyle: 'custom', ornamentImageId: 'med-private-abcd', customFonts: { body: 'font-0123456789abcdef0123456789abcdef' }, fonts: { display: 'georgia' } },
  };
}

test('designer projection is a detached explicit allowlist, excluding secrets and unverified media references', () => {
  const property = sample();
  const projected = projectDesignerView(property);
  const encoded = JSON.stringify(projected);
  for (const marker of ['secret-', 'secret.', 'med-private-abcd', 'font-0123456789abcdef0123456789abcdef', 'private-secret', 'wifiSsid', 'wifiPassword', 'archivedBy', 'guestAppPackages', 'logoUrl', 'defaultWelcomeImage']) {
    assert.equal(encoded.includes(marker), false, marker);
  }
  assert.equal(projected.name, 'Hotel A');
  assert.deepEqual(projected.amenities, []);
  assert.deepEqual(projected.houseRules, []);
  assert.deepEqual(projected.incompatibleLists, ['amenities', 'houseRules']);
  assert.deepEqual(projected.guestGuide, []);
  assert.deepEqual(projected.customGuide, []);
  assert.equal(projected.guideReadOnly, true);
  assert.deepEqual(projected.tvAppearance, { version: 1, elements: { heading: { fontSize: 48 } }, ornamentStyle: 'custom', fonts: { display: 'georgia' } });
  projected.tvAppearance!.elements.heading!.fontSize = 99;
  projected.checkoutChecklist[0] = 'Changed';
  assert.equal(property.amenities[0].title, 'Pool');
  assert.equal(property.customGuide![0].children[0].title, 'Two');
  assert.equal(property.tvAppearance!.elements.heading!.fontSize, 48);
  assert.equal(property.checkoutChecklist[0], 'Keys');
});

test('invalid historical appearance does not pass arbitrary nested fields into the projection', () => {
  const property = sample();
  property.tvAppearance = { version: 1, elements: { heading: { fontSize: 48, password: 'secret-nested' } } } as unknown as Property['tvAppearance'];
  assert.equal(projectDesignerView(property).tvAppearance, null);
});

test('unsupported list values are hidden instead of becoming an editable baseline', () => {
  const property = sample();
  property.amenities = [{ id: 'old id', icon: 'pool', title: 'Legacy', subtitle: '' }];
  property.houseRules = [{ id: 'rule', icon: 'info', label: '' }];
  property.checkoutChecklist = ['x'.repeat(301)];
  const view = projectDesignerView(property);
  assert.deepEqual(view.incompatibleLists, ['amenities', 'houseRules', 'checkoutChecklist']);
  assert.deepEqual(view.amenities, []); assert.deepEqual(view.houseRules, []); assert.deepEqual(view.checkoutChecklist, []);
});
