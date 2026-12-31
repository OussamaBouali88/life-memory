import { env } from '../config/env.js';
import { redactPaths, redactSensitive, safePath } from './logger.js';

const TIMEOUT_MS = 3000;

/**
 * Optional error-monitoring webhook (LM-289).
 *
 * When ERROR_REPORTING_WEBHOOK is configured, unexpected 5xx responses POST a
 * small, redacted JSON incident (service, request id, method, path, status and
 * error name/code) to the webhook. Delivery is best-effort and never blocks or
 * breaks the HTTP response. Nothing is sent when no webhook is configured.
 */
export function createErrorReporter({
  webhookUrl = env.ERROR_REPORTING_WEBHOOK,
  fetchImpl = fetch,
  timeoutMs = TIMEOUT_MS,
  environment = env.NODE_ENV,
  now = () => new Date().toISOString(),
} = {}) {
  return {
    async report({ requestId, method, path, status, error }) {
      if (!webhookUrl) return { sent: false, reason: 'not-configured' };

      const payload = {
        service: 'life-memory-backend',
        environment,
        timestamp: now(),
        requestId: requestId ?? null,
        method: method ?? 'GET',
        path: safePath(path),
        status: status ?? 500,
        error: {
          name: error?.name ?? 'Error',
          code: error?.code ?? null,
          message: redactPaths(
            redactSensitive(
              typeof error?.message === 'string' ? error.message.slice(0, 500) : 'Unknown error',
            ),
          ),
        },
      };

      try {
        const response = await fetchImpl(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(timeoutMs),
        });
        return { sent: response.ok, status: response.status };
      } catch (error) {
        return { sent: false, reason: error?.code ?? error?.name ?? 'unknown' };
      }
    },
  };
}

export const errorReporter = createErrorReporter();
