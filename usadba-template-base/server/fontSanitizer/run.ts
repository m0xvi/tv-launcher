import { createFontSanitizer } from './sanitize.ts';
import { createFontWorker } from './worker.ts';

// This executable is intended ONLY for the restricted worker container.
const token = process.env.FONT_WORKER_TOKEN ?? '';
const sanitizer = createFontSanitizer({ executable: '/opt/ots/ots/ots-sanitize', tempRoot: '/tmp' });
const server = createFontWorker(token, sanitizer);
server.listen(9081, '0.0.0.0', () => console.log('Font worker listening on private network'));
