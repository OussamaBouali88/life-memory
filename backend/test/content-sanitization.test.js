import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createConversationSchema,
  createMemorySchema,
  escapeHtml,
  namedResourceSchema,
  registerSchema,
  sanitizeMultilineText,
  sanitizeSingleLineText,
  searchQuerySchema,
  sendMessageSchema,
  tagSchema,
  updateMemorySchema,
} from '@life-memory/shared';

test('single-line and multiline sanitizers strip markup, encoded payloads and controls', () => {
  assert.equal(
    sanitizeSingleLineText('<script>alert("xss")</script>Summer <b>Trip</b>'),
    'Summer Trip',
  );
  assert.equal(sanitizeSingleLineText('<img src=x onerror="alert(1)">Photo'), 'Photo');
  assert.equal(sanitizeSingleLineText('&lt;script&gt;alert(1)&lt;/script&gt;Safe'), 'Safe');
  assert.equal(sanitizeSingleLineText('&#60;img src=x onerror=alert(1)&#62;Nice'), 'Nice');
  assert.equal(sanitizeSingleLineText('A\u0000B\u0007C\nD\tE'), 'ABC D E');
  assert.equal(sanitizeSingleLineText('1 < 2 & 3 > 2'), '1 < 2 & 3 > 2');
  assert.equal(sanitizeSingleLineText('Tom &amp; Jerry'), 'Tom & Jerry');
  assert.doesNotMatch(
    sanitizeSingleLineText('<scr<script>ipt>alert(1)</script>'),
    /<[a-z/!?]/i,
  );

  const multiline = sanitizeMultilineText('<b>Day 1</b>\n<script>steal()</script>Swim\r\n& more');
  assert.equal(multiline, 'Day 1\nSwim\n& more');
  assert.equal(sanitizeMultilineText(' A\u0000B\u0007C\u000BD '), ' ABCD ');
});

test('sanitization is idempotent and removes multiply-encoded markup', () => {
  const samples = [
    '&amp;#60;script&amp;#62;alert(1)&amp;#60;/script&amp;#62;',
    '&amp;amp;#60;b&amp;amp;#62;Hi&amp;amp;#60;/b&amp;amp;#62;',
    '&amp;lt;script&amp;gt;alert(1)&amp;lt;/script&amp;gt;',
    '&am<b>p;lt;b&gt;x&lt;/b&gt;',
    '1 < 2 & 3 > 2',
    'Tom &amp; Jerry',
    'A\u0000B\nC &amp;amp; D',
  ];
  for (const sample of samples) {
    const single = sanitizeSingleLineText(sample);
    assert.equal(sanitizeSingleLineText(single), single, JSON.stringify(sample));
    const multiline = sanitizeMultilineText(sample);
    assert.equal(sanitizeMultilineText(multiline), multiline, JSON.stringify(sample));
  }

  assert.equal(sanitizeSingleLineText('1 < 2 & 3 > 2'), '1 < 2 & 3 > 2');
  assert.equal(sanitizeSingleLineText('Tom &amp; Jerry'), 'Tom & Jerry');
  assert.equal(
    sanitizeSingleLineText('&amp;amp;#60;b&amp;amp;#62;Hi&amp;amp;#60;/b&amp;amp;#62;'),
    'Hi',
  );
  for (const encoded of [
    '&amp;#60;script&amp;#62;alert(1)&amp;#60;/script&amp;#62;',
    '&amp;amp;#60;script&amp;amp;#62;alert(1)&amp;amp;#60;/script&amp;amp;#62;',
    '&#x26;#x3C;script&#x26;#x3E;alert(1)&#x26;#x3C;/script&#x26;#x3E;',
  ]) {
    assert.equal(sanitizeSingleLineText(encoded), '', encoded);
    assert.equal(sanitizeMultilineText(encoded), '', encoded);
  }
});

test('escapeHtml encodes every HTML-significant character for HTML contexts', () => {
  assert.equal(
    escapeHtml(`<script>alert("x" & 'y')</script>`),
    '&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39;)&lt;/script&gt;',
  );
  assert.equal(escapeHtml(null), '');
});

test('shared schemas sanitize every user-generated text field', () => {
  const memory = createMemorySchema.parse({
    title: '<b>Safe</b> title',
    description: '<img src=x onerror=alert(1)>Line 1\n<script>x()</script>Line 2',
    location: '<svg onload=alert(1)>Lisbon',
  });
  assert.equal(memory.title, 'Safe title');
  assert.equal(memory.description, 'Line 1\nLine 2');
  assert.equal(memory.location, 'Lisbon');

  assert.deepEqual(updateMemorySchema.parse({ description: '<i>Updated</i> notes' }), {
    description: 'Updated notes',
  });
  assert.equal(createMemorySchema.safeParse({ title: '<script></script>' }).success, false);
  assert.equal(
    updateMemorySchema.safeParse({ title: '<iframe src="x"></iframe>' }).success,
    false,
  );

  const registered = registerSchema.parse({
    email: 'safe@example.com',
    password: '<script>KeepMyPassword1</script>',
    displayName: '<b>Alice</b>',
  });
  assert.equal(registered.displayName, 'Alice');
  // Passwords are secrets, never markup-sanitized.
  assert.equal(registered.password, '<script>KeepMyPassword1</script>');

  assert.equal(namedResourceSchema.parse({ name: '<i>Work</i>' }).name, 'Work');
  assert.equal(tagSchema.parse({ name: '<u>urgent</u>' }).name, 'urgent');
  assert.equal(createConversationSchema.parse({ title: '<b>Trip</b> planning' }).title, 'Trip planning');
  assert.equal(
    sendMessageSchema.parse({ content: '<b>Hello</b>\n<script>bad()</script>World' }).content,
    'Hello\nWorld',
  );
  assert.equal(searchQuerySchema.parse({ q: '<b>Lisbon</b>' }).q, 'Lisbon');
});
