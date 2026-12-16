/** Prevent known platform/settings components from being added by mistake.
 * This is display filtering, not Android kiosk or device security. */
const BLOCKED_GUEST_PACKAGES = new Set([
  'com.tcl.settings', 'com.tcl.dashboard', 'com.tcl.initsetup', 'com.tcl.usercenter',
  'com.tcl.tcl_bt_rcu_service', 'com.tcl.copydatatotv', 'com.tcl.messagebox',
  'com.google.android.tvlauncher', 'com.google.android.tv.remote.service',
  'com.google.android.webview', 'com.google.android.gms', 'com.google.android.packageinstaller',
  'com.android.vending', 'com.android.tv.settings',
]);
export function isAllowedGuestPackage(pkg: string): boolean {
  const name = pkg.toLowerCase();
  return !name.startsWith('com.android.') && !name.startsWith('android.') && !BLOCKED_GUEST_PACKAGES.has(name);
}
