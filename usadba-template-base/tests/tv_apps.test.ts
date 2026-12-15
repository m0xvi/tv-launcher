import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guestEntertainmentApps, parseLaunchableApps } from '../src/lib/tvApps';

test('launchable apps are validated and deduplicated', () => {
  const list = parseLaunchableApps(JSON.stringify([
    { name: 'Видео', packageName: 'com.example.video' },
    { name: 'Duplicate', packageName: 'com.example.video' },
    { name: 'Invalid', packageName: 'not a package' },
    { name: '', packageName: 'com.example.empty' },
  ]));
  assert.deepEqual(list, [{ name: 'Видео', packageName: 'com.example.video' }]);
  assert.throws(() => parseLaunchableApps('{}'));
});

test('only bounded PNG data URLs are accepted as native icons', () => {
  const apps = parseLaunchableApps(JSON.stringify([
    { name: 'One', packageName: 'org.example.one', icon: 'data:image/png;base64,YQ==' },
    { name: 'Two', packageName: 'org.example.two', icon: 'https://example.org/a.png' },
  ]));
  assert.equal(apps[0].icon, 'data:image/png;base64,YQ==');
  assert.equal(apps[1].icon, undefined);
});

test('guest showcase excludes settings and unapproved system applications', () => {
  assert.deepEqual(guestEntertainmentApps([
    { name: 'YouTube', packageName: 'com.google.android.youtube.tv' },
    { name: 'Настройки', packageName: 'com.android.tv.settings' },
    { name: 'YouTube', packageName: 'com.example.fake' },
  ]), [{ name: 'YouTube', packageName: 'com.google.android.youtube.tv' }]);
});

test('confirmed entertainment packages are available without enabling settings', () => {
  const packages = ['ru.kinopoisk.tv', 'ru.ivi.client', 'ru.rt.video.app.tv', 'ru.rutube.app', 'com.vk.tv', 'ru.more.play', 'com.tcl.settings'];
  const list = guestEntertainmentApps(packages.map(packageName => ({ name: packageName, packageName })));
  assert.deepEqual(list.map(app => app.packageName), packages.slice(0, -1));
});
