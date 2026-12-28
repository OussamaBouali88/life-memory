# User-Generated Content Sanitization (LM-275)

Free-text user content is sanitized before it is validated, stored or forwarded
to services such as search and the AI assistant.

## Input sanitization

The shared schemas in `@life-memory/shared` use `sanitizedTextSchema` from
`shared/src/sanitize.js`, so the backend and frontend apply the same rules:

- Unicode NFC normalization and repeated HTML entity decoding (`&lt;`, `&#60;`,
  `&amp;`, ...) interleaved with markup stripping until the value stops
  changing, so sanitization is idempotent and nested-encoded markup such as
  `&amp;#60;script&amp;#62;` is removed before validation.
- Removal of dangerous element blocks (`script`, `style`, `iframe`, `object`,
  `embed`, `noscript`, `template`, `svg`, `math`), HTML comments, declarations
  and processing instructions.
- Repeated stripping of all remaining opening/closing tags and unclosed tag
  openers, including nested tag tricks.
- Removal of NUL/C0/C1 control characters. Newlines and tabs are preserved only
  for multiline fields (memory descriptions, chat messages); single-line fields
  turn them into spaces.
- Trimming and the existing min/max bounds run after sanitization, so a value
  made only of markup (for example `<script></script>`) fails required-field
  validation with `400 Validation failed`.
- Passwords, tokens and other credentials are never sanitized.

Covered fields: memory `title`, `description` (notes) and `location`; category
and tag `name`; conversation `title` and message `content`; profile
`displayName`; and search query `q`. Service functions also sanitize their own
inputs as defense in depth for callers that bypass HTTP validation.

## Output encoding

- The API always returns JSON (`application/json; charset=utf-8`) and now sends
  `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`
  and `Referrer-Policy: no-referrer` on every response, so responses cannot be
  sniffed or rendered as an active HTML document.
- The React client renders every user value through JSX text expressions, which
  HTML-escape automatically. A frontend regression test
  (`frontend/test/content-safety.test.js`) fails if `dangerouslySetInnerHTML`,
  `innerHTML`, `document.write`, `eval` or `new Function` are introduced.
- `escapeHtml()` is exported from `@life-memory/shared` for any future
  server-rendered or HTML-attribute context.

## Verification

- `backend/test/content-sanitization.test.js` — sanitizer and schema unit tests.
- `backend/test/content-sanitization.http.test.js` — end-to-end API tests for
  memory, category, tag, conversation, message and profile content plus headers.
- `frontend/test/content-safety.test.js` — no raw HTML rendering sinks in the
  React client.
