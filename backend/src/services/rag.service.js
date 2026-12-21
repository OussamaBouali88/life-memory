import { retrieveMemoriesForQuestion } from './memory-retrieval.service.js';
import { getAiProvider } from './ai-provider.service.js';
import { parseQuestionIntent } from './query-intent.service.js';

/**
 * Retrieval-augmented answer generation (LM-265).
 *
 * The answer is produced only from memories retrieved for the signed-in user
 * and minimized by the LM-280 privacy gate. When nothing matches we return a
 * clear "not found" answer and never call the chat provider, so the assistant
 * cannot fabricate an experience or spend a token on an empty context.
 */

export const NO_MATCH_ANSWER =
  "I couldn't find any of your memories that answer that. Try mentioning a place, date or title I might recognize.";

export async function answerQuestion(user, question, options = {}) {
  const provider = options.provider ?? getAiProvider();
  // LM-263: dates, categories and keywords are extracted once from the
  // question and shared with the retriever and the HTTP response.
  const intent = options.intent ?? (await parseQuestionIntent(user, question));
  const hits = await retrieveMemoriesForQuestion(user, question, { ...options, intent });

  const sources = hits.map((hit) => ({
    id: hit.memory.id,
    title: hit.memory.title,
    score: Math.round(hit.score * 100) / 100,
    source: hit.source,
  }));

  if (hits.length === 0) {
    return { answer: NO_MATCH_ANSWER, sources: [], matched: false, model: null, intent };
  }

  const answer = await provider.generateAnswer({
    question,
    context: hits.map((hit) => hit.memory),
  });

  return { answer, sources, matched: true, model: provider.name, intent };
}
