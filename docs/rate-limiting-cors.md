# Rate Limiting and CORS Configuration (LM-274)

The API enforces a strict CORS allowlist and per-IP rate limits before any route
handler runs.

## CORS

- `CORS_ORIGIN` accepts a comma-separated list of exact `http(s)` origins, for
  example `http://localhost:5173,https://app.example.com`.
- Wildcards (`*`), credentials in the URL, paths, queries and hashes are rejected
  at startup by environment validation.
- Allowed origins receive `Access-Control-Allow-Origin` (echoing the exact
  origin), `Access-Control-Allow-Credentials: true`, and `Vary: Origin`.
- Requests from other browser origins are rejected with `403` and never reach a
  route handler. Requests without an `Origin` header (curl, server-to-server,
  same-origin) are allowed without CORS headers.
- Only `GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS` and the
  `Authorization` / `Content-Type` headers are allowed. Preflight results are
  cached for 10 minutes.

## Rate limiting

Both buckets use a fixed window keyed by the client IP (`req.ip`). Proxy headers
such as `X-Forwarded-For` are ignored unless Express `trust proxy` is explicitly
configured, so clients cannot spoof their way out of a limit.

| Bucket | Environment variables | Default |
| --- | --- | --- |
| All `/api/*` routes | `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_MAX` | 15 min, 300 requests |
| `/api/auth/register`, `/login`, `/forgot-password`, `/reset-password`, `/verify-email` | `AUTH_RATE_LIMIT_WINDOW_MS`, `AUTH_RATE_LIMIT_MAX` | 15 min, 30 requests |

Responses include `RateLimit-Limit`, `RateLimit-Remaining` and
`RateLimit-Reset`. A blocked request receives `429 Too Many Requests`, a
`Retry-After` header (seconds) and `{ "error": "..." }`.
