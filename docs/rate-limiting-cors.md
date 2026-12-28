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

### Limitations and deployment notes

- **In-memory counters per process.** Counters live in a process-local `Map`:
  they reset whenever the backend restarts and are not shared between multiple
  backend instances. The default limits assume a single process; with multiple
  instances deployed, each instance enforces its own limits, so effective limits
  are per-instance and a shared store (for example Redis) would be needed to
  enforce global limits.
- **Reverse proxy.** Behind a reverse proxy or load balancer, configure Express
  `trust proxy` (for example `app.set('trust proxy', 1)` or the proxy's exact
  address/subnet) so `req.ip` reflects the real client address. Without it, all
  clients appear as the proxy IP and share a single bucket. Do not blindly
  trust `X-Forwarded-For` from untrusted hops: that would let clients spoof
  arbitrary IPs and bypass the limit.

| Bucket | Environment variables | Default |
| --- | --- | --- |
| All `/api/*` routes | `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_MAX` | 15 min, 300 requests |
| `/api/auth/register`, `/login`, `/forgot-password`, `/reset-password`, `/verify-email` | `AUTH_RATE_LIMIT_WINDOW_MS`, `AUTH_RATE_LIMIT_MAX` | 15 min, 30 requests |

`/api/auth/refresh` and `/api/auth/logout` intentionally stay on the general
`/api` bucket rather than the stricter auth bucket. Refresh tokens are
high-entropy and rotation-protected, and limiting refresh could break normal
token refresh across multiple tabs, so the tighter bucket is reserved for
credential-entry and token-entry endpoints listed above.

Responses include `RateLimit-Limit`, `RateLimit-Remaining` and
`RateLimit-Reset`. A blocked request receives `429 Too Many Requests`, a
`Retry-After` header (seconds) and `{ "error": "..." }`.
