# Application logging and error monitoring (LM-289)

The API emits structured JSON log lines (one object per line) instead of ad-hoc `console.error`
calls, with an `X-Request-Id` correlation header on every response.

## Logging

`backend/src/lib/logger.js`:

```json
{"timestamp":"2026-12-31T...","level":"info","service":"life-memory-backend","message":"request","requestId":"...","method":"GET","path":"/api/health","status":200,"durationMs":4}
```

- `LOG_LEVEL`: `debug | info | warn | error` (default `info`). `info`/`debug` go to stdout,
  `warn`/`error` to stderr.
- `server.js` logs `server_started` through the logger; `app.js` logs one `request` line per
  response and `unhandled_error` for unexpected 5xx (excluding intentional 501 stubs). Base fields
  (`timestamp`, `level`, `service`, `message`) cannot be overwritten by caller fields; error
  details are carried as `errorName` / `errorMessage`.
- Paths are stripped of query strings before logging (`safePath`), so one-time links such as
  `/api/auth/verify-email?token=...` never appear in logs.
- `redactSensitive` masks keys like `password`, `passwordHash`, `accessToken`, `refreshToken`,
  `authorization`, `cookie`, `secret`, `storagePath` and `devUrl`, as well as `Bearer ...` values
  and credentials embedded in URLs.

## Error monitoring

Set `ERROR_REPORTING_WEBHOOK` to receive a small, redacted incident on unexpected 5xx responses:

```json
{
  "service": "life-memory-backend",
  "environment": "production",
  "timestamp": "...",
  "requestId": "...",
  "method": "GET",
  "path": "/api/memories",
  "status": 500,
  "error": { "name": "Error", "code": null, "message": "..." }
}
```

- Delivery is fire-and-forget with a 3 s timeout; a failing webhook never changes the HTTP
  response. No headers, request bodies, query strings, tokens or file paths are sent: after
  secret redaction, absolute POSIX/Windows filesystem paths in the error message are replaced
  with `[path]`.
- Without the env var, nothing is sent (`{ sent: false, reason: 'not-configured' }`).

## Tests

`backend/test/logging.test.js` covers redaction, level filtering, safe paths, webhook payloads,
`X-Request-Id` on responses and that query tokens are absent from access logs. `createApp` accepts
an injected logger/reporter so these assertions do not depend on stdout capture.
