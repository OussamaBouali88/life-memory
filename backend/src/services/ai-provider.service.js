import { env } from '../config/env.js';
import { HttpError } from '../lib/http-error.js';

/**
 * AI provider boundary for LM-264/265, hardened by LM-269.
 *
 * Every prompt is assembled by our own services from privacy-minimized memory
 * fields (see ai-privacy.service.js); a provider never reads the memory store
 * itself. With no API key configured the local provider produces deterministic
 * extractive answers, so development and tests never call a paid service.
 *
 * Provider credentials are read only from server-side env, are never logged or
 * attached to errors, and raw provider payloads are reduced to the fields the
 * backend needs before leaving this module.
 */

/**
 * Hard grounding rule sent as the system message on every chat completion.
 * Exported so tests can assert that no answer request omits it.
 */
export const GROUNDING_SYSTEM_PROMPT = [
  'You answer questions about the user\'s personal memories.',
  'Use only the memories supplied in the context. Never invent, guess or',
  'claim an experience that is not in the context. If the context does not',
  'contain the answer, say that you could not find it in the user\'s memories.',
  'Keep the answer short and write in the same language as the question.',
].join(' ');

const STOPWORDS = new Set([
  'a', 'an', 'and', 'at', 'about', 'did', 'do', 'does', 'for', 'from', 'how',
  'i', 'in', 'into', 'is', 'it', 'me', 'my', 'of', 'on', 'or', 'our', 'that',
  'the', 'this', 'to', 'was', 'were', 'what', 'when', 'where', 'who', 'with',
  'you', 'your',
]);

const MAX_CONTEXT_MEMORIES = 50;

function invalidAiRequest() {
  return new HttpError(400, 'Invalid AI request');
}

function tokens(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((token) => token && !STOPWORDS.has(token));
}

function assertBoundedText(value, maxInputChars, { allowEmpty = false } = {}) {
  if (typeof value !== 'string') throw invalidAiRequest();
  const trimmed = value.trim();
  if (!allowEmpty && !trimmed) throw invalidAiRequest();
  if (value.length > maxInputChars) throw invalidAiRequest();
  return trimmed;
}

function assertQuestionAndContext(input, maxInputChars) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw invalidAiRequest();
  }
  const question = assertBoundedText(input.question, maxInputChars);
  const context = input.context;
  if (!Array.isArray(context) || context.length > MAX_CONTEXT_MEMORIES) {
    throw invalidAiRequest();
  }
  for (const memory of context) {
    if (!memory || typeof memory !== 'object' || Array.isArray(memory)) {
      throw invalidAiRequest();
    }
    for (const field of ['title', 'description', 'date', 'location']) {
      if (memory[field] !== undefined && memory[field] !== null && typeof memory[field] !== 'string') {
        throw invalidAiRequest();
      }
    }
    if (!memory.title || !String(memory.title).trim()) throw invalidAiRequest();
  }
  return { question, context };
}

/** Render the only context a chat provider is allowed to see. */
export function buildGroundedPrompt(question, context) {
  const lines = context.map((memory, index) => {
    const detail = [memory.description, memory.date, memory.location].filter(Boolean).join(' · ');
    return `${index + 1}. ${memory.title}${detail ? ` — ${detail}` : ''}`;
  });
  return [
    'Memories (the only information you may use):',
    ...lines,
    '',
    `Question: ${question}`,
  ].join('\n');
}

/** Deterministic fallback used when no provider key is configured. */
export function createLocalAiProvider({ maxInputChars = env.AI_MAX_INPUT_CHARS } = {}) {
  return {
    name: 'local-extractive',
    async embed(text) {
      const input = assertBoundedText(text, maxInputChars);
      // Stable 64-dimension hashing embedding. It is only used when a caller
      // explicitly asks for semantic mode with an injected embedding store;
      // real embeddings come from LM-262 via a configured provider.
      const vector = new Array(64).fill(0);
      for (const token of tokens(input)) {
        let hash = 0;
        for (const char of token) hash = (hash * 31 + char.codePointAt(0)) % vector.length;
        vector[hash] += 1;
      }
      const norm = Math.hypot(...vector) || 1;
      return vector.map((value) => value / norm);
    },
    async generateAnswer(input) {
      const { question, context } = assertQuestionAndContext(input, maxInputChars);
      // Extractive: every sentence is copied from the supplied context, so the
      // fallback cannot fabricate an experience. `question` is accepted for
      // API symmetry and intentionally unused.
      void question;
      const lines = context.slice(0, 3).map((memory) => {
        const detail = [memory.description, memory.date, memory.location].filter(Boolean).join(' · ');
        return `- ${memory.title}${detail ? `: ${detail}` : ''}`;
      });
      return `Here is what I found in your memories:\n${lines.join('\n')}`;
    },
  };
}

/** OpenAI-compatible provider (verified against the live public API contract). */
export function createOpenAiProvider({
  apiKey = env.OPENAI_API_KEY,
  baseUrl = env.OPENAI_BASE_URL,
  embeddingModel = env.OPENAI_EMBEDDING_MODEL,
  chatModel = env.OPENAI_CHAT_MODEL,
  timeoutMs = env.AI_TIMEOUT_MS,
  maxInputChars = env.AI_MAX_INPUT_CHARS,
  fetchImpl = fetch,
} = {}) {
  const key = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (!key) {
    throw new HttpError(503, 'AI provider is not configured', { code: 'AI_PROVIDER_UNAVAILABLE' });
  }

  let base;
  try {
    base = new URL(String(baseUrl));
  } catch {
    throw new HttpError(503, 'AI provider is not configured', { code: 'AI_PROVIDER_UNAVAILABLE' });
  }
  if (base.protocol !== 'http:' && base.protocol !== 'https:') {
    throw new HttpError(503, 'AI provider is not configured', { code: 'AI_PROVIDER_UNAVAILABLE' });
  }
  const endpoint = (path) =>
    new URL(`${base.toString().replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`).toString();
  const limitMs = Number.isInteger(timeoutMs) && timeoutMs > 0 ? timeoutMs : env.AI_TIMEOUT_MS;

  async function call(path, body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), limitMs);
    try {
      let response;
      try {
        response = await fetchImpl(endpoint(path), {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
      } catch (error) {
        if (
          controller.signal.aborted ||
          error?.name === 'TimeoutError' ||
          error?.name === 'AbortError'
        ) {
          throw new HttpError(504, 'AI provider timed out', { code: 'AI_PROVIDER_TIMEOUT' });
        }
        // Never forward the underlying error: it can include credentials or URLs.
        throw new HttpError(502, 'AI provider request failed', { code: 'AI_PROVIDER_ERROR' });
      }

      if (!response.ok) {
        // Never forward provider bodies or headers: they can contain account
        // details or echoed credentials.
        if (response.status === 429) {
          throw new HttpError(429, 'AI provider rate limit exceeded', {
            code: 'AI_PROVIDER_RATE_LIMITED',
          });
        }
        throw new HttpError(502, 'AI provider request failed', { code: 'AI_PROVIDER_ERROR' });
      }

      try {
        const payload = await response.json();
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
          throw new Error('non-object provider response');
        }
        return payload;
      } catch (error) {
        if (error instanceof HttpError) throw error;
        if (controller.signal.aborted || error?.name === 'AbortError') {
          throw new HttpError(504, 'AI provider timed out', { code: 'AI_PROVIDER_TIMEOUT' });
        }
        throw new HttpError(502, 'Invalid AI provider response', { code: 'AI_PROVIDER_ERROR' });
      }
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    name: 'openai',
    async embed(text) {
      const input = assertBoundedText(text, maxInputChars);
      const payload = await call('/embeddings', { input, model: embeddingModel });
      const vector = payload?.data?.[0]?.embedding;
      if (
        !Array.isArray(vector) ||
        vector.length === 0 ||
        !vector.every((value) => typeof value === 'number' && Number.isFinite(value))
      ) {
        throw new HttpError(502, 'Invalid AI provider response', { code: 'AI_PROVIDER_ERROR' });
      }
      return vector;
    },
    async generateAnswer(input) {
      const { question, context } = assertQuestionAndContext(input, maxInputChars);
      const prompt = buildGroundedPrompt(question, context);
      if (prompt.length > maxInputChars * 2) throw invalidAiRequest();
      const payload = await call('/chat/completions', {
        model: chatModel,
        messages: [
          { role: 'system', content: GROUNDING_SYSTEM_PROMPT },
          { role: 'user', content: prompt },
        ],
        temperature: 0,
      });
      const answer = payload?.choices?.[0]?.message?.content;
      if (typeof answer !== 'string' || !answer.trim()) {
        throw new HttpError(502, 'Invalid AI provider response', { code: 'AI_PROVIDER_ERROR' });
      }
      return answer.trim();
    },
  };
}

/** Select the configured provider; tests pass their own via service options. */
export function getAiProvider(override) {
  if (override) return override;
  return env.OPENAI_API_KEY ? createOpenAiProvider() : createLocalAiProvider();
}
