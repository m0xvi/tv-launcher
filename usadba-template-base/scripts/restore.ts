/**
 * Restore a backup made by `npm run backup`. Stop the server first.
 *   npm run restore -- <backup dir> --verify-only   check the backup, change nothing
 *   --require-media-integrity                       reject old format without media inventory
 *   --require-no-missing-media                      reject backups reporting missing media
 *   npm run restore -- <backup dir> --force         replace current data (kept as .pre-restore-*)
 */
import { dataPaths, restoreBackup, verifyBackup } from './backup-lib.js';

const args = process.argv.slice(2);
const from = args.find((a) => !a.startsWith('--'));
if (!from) {
  console.error('Usage: npm run restore -- <backup dir> [--verify-only] [--force]');
  process.exit(2);
}
try {
  const requireMediaIntegrity = args.includes('--require-media-integrity');
  const requireNoMissingMedia = args.includes('--require-no-missing-media');
  const m = verifyBackup(from, { requireMediaIntegrity, requireNoMissingMedia });
  if (m.format === 1) console.warn('Warning: legacy backup does not verify media files.');
  if (args.includes('--verify-only')) {
    console.log(`Backup OK: taken ${m.createdAt}, integrity ${m.integrity}, rows ${JSON.stringify(m.rowCounts)}, ${m.uploadsFiles} media files`);
  } else {
    const { manifest, kept } = restoreBackup({ from, ...dataPaths(), force: args.includes('--force'), requireMediaIntegrity, requireNoMissingMedia });
    console.log(`Restored backup taken ${manifest.createdAt}: rows ${JSON.stringify(manifest.rowCounts)}, ${manifest.uploadsFiles} media files`);
    if (kept.length) console.log(`Previous data kept at: ${kept.join(', ')}`);
    console.log('Start the server again with the JWT_SECRET that was in use when the backup was taken. With a different secret every TV must be paired again and staff must sign in again.');
  }
} catch (err) {
  console.error(`Restore failed: ${(err as Error).message}`);
  process.exit(1);
}
