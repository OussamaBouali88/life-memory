import { env } from '../config/env.js';

/**
 * Structured JSON logging (LM-289).
 *
 * Every line is a single JSON object with a timestamp, level, service name and
 * message. Sensitive fields and Bearer tokens are redacted before anything is
 * written, so credentials, refresh tokens and verification links cannot leak
 * into logs. Paths are logged without query strings (which can carry one-time
 * tokens).
 */

const LEVELS = Object.freeze({ debug: 10, info: 20, warn: 30, error: 40 });

const REDACTED_KEYS = new Set([
  'password',
  'passwordhash',
  'currentpassword',
  'newpassword',
  'token',
  'tokens',
  'accesstoken',
  'refreshtoken',
  'authorization',
  'cookie',
  'secret',
  'apikey',
  'openaiapikey',
  'storagepath',
  'devurl',
]);

const BEARER_PATTERN = /\bBearer\s+[^\s,"']+/gi;
const CREDENTIAL_URL_PATTERN = /([a-z][a-z0-9+.-]*:\/\/)[^/\s@:]+:[^/\s@]+@/gi;
// Absolute POSIX or Windows filesystem paths (not URLs: slashes preceded by a
// word char or another slash are left alone).
const PATH_PATTERN = /(?<![\w:/])(?:[A-Za-z]:[\\/]|\/)[^\s'",)]+/g;

export function redactSensitive(value) {
  if (typeof value === 'string') {
    return value
      .replace(BEARER_PATTERN, 'Bearer [redacted]')
      .replace(CREDENTIAL_URL_PATTERN, '$1[redacted]@');
  }
  if (Array.isArray(value)) return value.map(redactSensitive);
  if (value instanceof Error) {
    return { name: value.name, message: redactSensitive(value.message) };
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, field]) => [
        key,
        REDACTED_KEYS.has(key.toLowerCase()) ? '[redacted]' : redactSensitive(field),
      ]),
    );
  }
  return value;
}

/** Replace absolute filesystem paths with `[path]` after secret redaction. */
export function redactPaths(value) {
  if (typeof value !== 'string') return value;
  return value.replace(PATH_PATTERN, '[path]');
}

/** Strip query strings so one-time tokens in URLs are never logged. */
export function safePath(path) {
  if (typeof path !== 'string') return '';
  return path.split('?')[0] || '/';
}

export function createLogger({
  level = 'info',
  write = (line, severity) => {
    const stream = severity === 'warn' || severity === 'error' ? process.stderr : process.stdout;
    stream.write(`${line}\n`);
  },
  now = () => new Date().toISOString(),
} = {}) {
  const threshold = LEVELS[level] ?? LEVELS.info;

  function log(severity, message, fields = {}) {
    if ((LEVELS[severity] ?? LEVELS.info) < threshold) return null;
    const line = JSON.stringify({
      ...redactSensitive(fields),
      // Base fields come last so caller fields can never overwrite the event
      // name or metadata.
      timestamp: now(),
      level: severity,
      service: 'life-memory-backend',
      message: typeof message === 'string' ? redactSensitive(message) : message,
    });
    write(line, severity);
    return line;
  }

  return {
    log,
    debug: (message, fields) => log('debug', message, fields),
    info: (message, fields) => log('info', message, fields),
    warn: (message, fields) => log('warn', message, fields),
    error: (message, fields) => log('error', message, fields),
  };
}

export const logger = createLogger({ level: env.LOG_LEVEL });
