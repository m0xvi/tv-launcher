import type { LaunchableApp } from './tvApps';

/** No guesses or settings packages: choose only the exact OEM app if Android exposes it. */
const PILOT_SYSTEM_APPS = {
  tv: 'com.tcl.tv',
  video: 'com.tcl.ui_mediaCenter',
} as const;

export function findPilotSystemApp(kind: keyof typeof PILOT_SYSTEM_APPS, apps: LaunchableApp[]): string | null {
  const expected = PILOT_SYSTEM_APPS[kind];
  return apps.some(app => app.packageName === expected) ? expected : null;
}
