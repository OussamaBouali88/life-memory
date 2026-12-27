/**
 * Strict CORS origin policy (LM-274).
 *
 * CORS_ORIGIN accepts a comma-separated list of exact browser origins. Wildcards
 * are rejected because the API sends credentialed requests, and wildcard
 * origins must never be combined with credentials.
 */
export function parseAllowedOrigins(value) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error('CORS_ORIGIN must contain at least one origin');
  }

  const entries = value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

  if (entries.length === 0) {
    throw new Error('CORS_ORIGIN must contain at least one origin');
  }

  const origins = new Set();
  for (const entry of entries) {
    if (entry === '*') {
      throw new Error('CORS_ORIGIN cannot use the wildcard "*"');
    }

    let url;
    try {
      url = new URL(entry);
    } catch {
      throw new Error(`Invalid CORS origin: ${entry}`);
    }

    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error(`CORS origin must use http or https: ${entry}`);
    }
    if (url.username || url.password || url.search || url.hash) {
      throw new Error(`CORS origin must not contain credentials, query or hash: ${entry}`);
    }
    if (url.pathname !== '/') {
      throw new Error(`CORS origin must not contain a path: ${entry}`);
    }

    origins.add(url.origin);
  }

  return [...origins];
}

export function createCorsOptions(value) {
  const allowedOrigins = new Set(parseAllowedOrigins(value));

  return {
    origin(origin, callback) {
      // Same-origin, curl and server-to-server requests have no Origin header.
      // They receive no CORS headers and proceed normally.
      if (!origin) {
        callback(null, false);
        return;
      }

      if (allowedOrigins.has(origin)) {
        callback(null, true);
        return;
      }

      const error = new Error('Origin not allowed by CORS');
      error.status = 403;
      callback(error);
    },
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type'],
    exposedHeaders: ['RateLimit-Limit', 'RateLimit-Remaining', 'RateLimit-Reset', 'Retry-After'],
    maxAge: 600,
    optionsSuccessStatus: 204,
  };
}
