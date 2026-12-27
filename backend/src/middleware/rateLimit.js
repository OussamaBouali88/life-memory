/**
 * Small dependency-free, per-client fixed-window rate limiter (LM-274).
 *
 * The client key is the socket IP (req.ip) unless a custom key generator is
 * provided. Express only trusts proxy headers when `trust proxy` is configured,
 * so X-Forwarded-For cannot be used to bypass the limit by default.
 */
const MAX_TRACKED_CLIENTS = 10_000;

function defaultKey(req) {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

export function createRateLimiter({
  windowMs,
  max,
  message = 'Too many requests, please try again later',
  keyGenerator = defaultKey,
  now = () => Date.now(),
}) {
  if (!Number.isInteger(windowMs) || windowMs <= 0) {
    throw new Error('Rate limiter windowMs must be a positive integer');
  }
  if (!Number.isInteger(max) || max <= 0) {
    throw new Error('Rate limiter max must be a positive integer');
  }

  const hits = new Map();
  let lastCleanup = 0;

  function cleanup(currentTime) {
    for (const [key, entry] of hits) {
      if (entry.resetAt <= currentTime) {
        hits.delete(key);
      }
    }
    lastCleanup = currentTime;
  }

  return function rateLimiter(req, res, next) {
    const currentTime = now();
    if (currentTime - lastCleanup >= Math.min(windowMs, 60_000)) {
      cleanup(currentTime);
    }

    const key = keyGenerator(req);
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= currentTime) {
      // Bound memory usage if an attacker cycles through many source addresses.
      if (!entry && hits.size >= MAX_TRACKED_CLIENTS) {
        const oldestKey = hits.keys().next().value;
        hits.delete(oldestKey);
      }
      entry = { count: 0, resetAt: currentTime + windowMs };
      hits.set(key, entry);
    }

    entry.count += 1;
    const remaining = Math.max(0, max - entry.count);
    const resetSeconds = Math.max(1, Math.ceil((entry.resetAt - currentTime) / 1000));

    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(remaining));
    res.setHeader('RateLimit-Reset', String(resetSeconds));

    if (entry.count > max) {
      res.setHeader('Retry-After', String(resetSeconds));
      return res.status(429).json({ error: message });
    }

    return next();
  };
}
