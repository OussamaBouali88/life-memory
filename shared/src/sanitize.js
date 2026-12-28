import { z } from 'zod';

/**
 * User-generated content sanitization and output-encoding helpers (LM-275).
 *
 * Stored content is treated as plain text: HTML markup, dangerous blocks,
 * control characters and encoded tag payloads are removed before validation.
 * The React client renders every value through JSX text nodes (auto-escaped)
 * and the API responds as JSON with nosniff/CSP headers, so output remains
 * encoded for its context without storing HTML entities in the database.
 */

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

const COMMENT = /<!--[\s\S]*?-->/g;
const CDATA = /<!\[CDATA\[[\s\S]*?\]\]>/g;
const DECLARATION = /<![^>]*>/g;
const PROCESSING = /<\?[\s\S]*?\?>/g;
const DANGEROUS_BLOCK =
  /<(script|style|iframe|object|embed|noscript|template|svg|math)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const TAG = /<\/?[a-zA-Z][^>]*>/g;
const UNCLOSED_TAG = /<[a-zA-Z!/?][^>]*$/g;

function decodeBasicEntities(value) {
  return value
    .replace(/&#(x[0-9a-fA-F]{1,6}|\d{1,7});/g, (_match, code) => {
      const codePoint =
        code[0].toLowerCase() === 'x' ? parseInt(code.slice(1), 16) : parseInt(code, 10);
      if (!Number.isInteger(codePoint) || codePoint <= 0 || codePoint > 0x10ffff) {
        return '';
      }
      try {
        return String.fromCodePoint(codePoint);
      } catch {
        return '';
      }
    })
    .replace(/&(amp|lt|gt|quot|apos|nbsp);/gi, (_match, name) => NAMED_ENTITIES[name.toLowerCase()]);
}

function stripMarkup(value) {
  if (!value.includes('<')) {
    return value;
  }
  let current = value;
  for (let pass = 0; pass < 8; pass += 1) {
    const next = current
      .replace(COMMENT, '')
      .replace(CDATA, '')
      .replace(DECLARATION, '')
      .replace(PROCESSING, '')
      .replace(DANGEROUS_BLOCK, '')
      .replace(TAG, '')
      .replace(UNCLOSED_TAG, '');
    if (next === current) {
      return next;
    }
    current = next;
  }
  return current.replace(TAG, '').replace(UNCLOSED_TAG, '');
}

function normalizeControls(value, multiline) {
  let text = value.replace(/\r\n?/g, '\n').replace(/[\u2028\u2029]/g, '\n');
  if (!multiline) {
    text = text.replace(/[\n\t]+/g, ' ');
  }
  // Remove NUL/C0/C1 control characters; multiline text may keep tab and LF.
  return multiline
    ? text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '')
    : text.replace(/[\u0000-\u001F\u007F-\u009F]/g, '');
}

// Decode entities until none remain so multiply-encoded markup (&amp;#60;script&amp;#62;)
// is exposed and stripped. Every decode replaces at least 4 characters with 1,
// so the loop strictly shrinks the string and always terminates.
function decodeEntitiesToFixedPoint(value) {
  let current = value.normalize('NFC');
  while (current.includes('&')) {
    const next = decodeBasicEntities(current);
    if (next === current) {
      break;
    }
    current = next;
  }
  return current.normalize('NFC');
}

// Repeat decode/normalize/strip until the output stops changing so sanitize is
// idempotent: sanitize(sanitize(x)) === sanitize(x), even when stripping a tag
// joins pieces into a new entity (&am<b>p;).
function sanitize(value, multiline) {
  if (typeof value !== 'string') {
    return value;
  }
  let text = value.normalize('NFC');
  for (;;) {
    let next = decodeEntitiesToFixedPoint(text);
    next = normalizeControls(next, multiline);
    next = stripMarkup(next);
    next = normalizeControls(next, multiline);
    next = decodeEntitiesToFixedPoint(next);
    if (next === text) {
      return next;
    }
    text = next;
  }
}

export function sanitizeSingleLineText(value) {
  return sanitize(value, false);
}

export function sanitizeMultilineText(value) {
  return sanitize(value, true);
}

/** Escape a value before placing it inside an HTML context. */
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => {
    switch (character) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      case "'":
        return '&#39;';
      default:
        return character;
    }
  });
}

/**
 * Shared Zod string pipeline: sanitize first, then trim and enforce bounds so
 * markup-only values cannot satisfy a required field.
 */
export function sanitizedTextSchema({
  min = 0,
  max,
  message,
  maxMessage,
  multiline = false,
} = {}) {
  const sanitizeValue = multiline ? sanitizeMultilineText : sanitizeSingleLineText;
  let validated = z.string().trim();
  if (min > 0) {
    validated = validated.min(min, message);
  }
  if (max !== undefined) {
    validated = maxMessage ? validated.max(max, maxMessage) : validated.max(max);
  }
  return z.string().transform(sanitizeValue).pipe(validated);
}
