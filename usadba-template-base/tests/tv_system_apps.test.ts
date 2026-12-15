import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findPilotSystemApp } from '../src/lib/tvSystemApps';

test('pilot buttons select only their exact launchable TCL app', () => {
  const apps = [
    { name: 'TV', packageName: 'com.tcl.tv' },
    { name: 'Настройки', packageName: 'com.tcl.settings' },
    { name: 'Медиа', packageName: 'com.tcl.ui_mediaCenter' },
  ];
  assert.equal(findPilotSystemApp('tv', apps), 'com.tcl.tv');
  assert.equal(findPilotSystemApp('video', apps), 'com.tcl.ui_mediaCenter');
  assert.equal(findPilotSystemApp('video', apps.slice(0, 2)), null);
  assert.equal(findPilotSystemApp('tv', [{ name: 'TV', packageName: 'com.example.tv' }]), null);
});
