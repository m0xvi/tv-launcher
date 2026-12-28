import type { RequestHandler } from 'express';
import { performance } from 'node:perf_hooks';

/**
 * SYNTHETIC TEST ONLY: per-process, peer-IP fixed-window limit, not suitable for
 * a reverse proxy or multiple workers. Do not use as production protection.
 */
const WINDOW_MS = 5 * 60_000;
const MAX_ATTEMPTS = 5;
const MAX_IPS = 10_000;
const PRUNE_MS = 60_000;
type Attempt = { count: number; expiresAt: number };
export function createLabLoginLimiter(clock: () => number = () => performance.now()): RequestHandler {
  const attempts = new Map<string, Attempt>();
  let nextPrune = 0; let lastTime = 0;
  return (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('Pragma', 'no-cache'); res.setHeader('X-Content-Type-Options', 'nosniff');
    // No forwarded header is trusted. Real proxies need an independently reviewed policy.
    if (req.app.get('trust proxy') !== false) { res.status(503).json({ error: 'Login unavailable' }); return; }
    let now: number;
    try { now = clock(); } catch { res.status(503).json({ error: 'Login unavailable' }); return; }
    const ip = req.ip;
    if (!Number.isFinite(now) || now < lastTime || now < 0 || now > Number.MAX_SAFE_INTEGER - WINDOW_MS || typeof ip !== 'string' || !ip || ip.length > 128) {
      res.status(503).json({ error: 'Login unavailable' }); return;
    }
    lastTime = now;
    if (now >= nextPrune) {
      for (const [key, value] of attempts) if (value.expiresAt <= now) attempts.delete(key);
      nextPrune = now + PRUNE_MS;
    }
    let item = attempts.get(ip);
    if (item && item.expiresAt <= now) { attempts.delete(ip); item = undefined; }
    if (!item) {
      if (attempts.size >= MAX_IPS) { res.status(503).json({ error: 'Login unavailable' }); return; }
      item = { count: 0, expiresAt: now + WINDOW_MS }; attempts.set(ip, item);
    }
    if (item.count >= MAX_ATTEMPTS) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((item.expiresAt - now) / 1000))));
      res.status(429).json({ error: 'Try again later' }); return;
    }
    item.count++; next();
  };
}
