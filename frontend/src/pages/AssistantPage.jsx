import { sendMessageSchema } from '@life-memory/shared';
import { Bot, MessageCircle, Plus, Send, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Alert } from '../components/ui/Alert.jsx';
import { Button } from '../components/ui/Button.jsx';
import { Card } from '../components/ui/Card.jsx';
import { api, apiErrorMessage } from '../lib/api.js';

/**
 * AI Assistant chat interface (LM-261).
 *
 * Conversations and messages are persisted through the LM-260 API. Generating
 * grounded answers from memories is LM-263–265; until then the UI stores the
 * user's messages and says so plainly instead of faking a reply.
 */
export function AssistantPage() {
  const [conversations, setConversations] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [booting, setBooting] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [fieldError, setFieldError] = useState('');
  const endRef = useRef(null);

  useEffect(() => {
    let active = true;

    async function restore() {
      try {
        const { data } = await api.get('/api/conversations');
        if (!active) return;

        let list = data.conversations ?? [];
        if (list.length === 0) {
          const { data: created } = await api.post('/api/conversations', {
            title: 'New conversation',
          });
          if (!active) return;
          list = [created.conversation];
        }

        setConversations(list);
        setActiveId(list[0].id);
      } catch (err) {
        if (active) setError(apiErrorMessage(err, 'Could not load your conversations.'));
      } finally {
        if (active) setBooting(false);
      }
    }

    restore();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!activeId) return undefined;
    let active = true;

    setLoadingMessages(true);
    setError('');
    api
      .get(`/api/conversations/${activeId}/messages`)
      .then(({ data }) => {
        if (active) setMessages(data.messages ?? []);
      })
      .catch((err) => {
        if (active) setError(apiErrorMessage(err, 'Could not load this conversation.'));
      })
      .finally(() => {
        if (active) setLoadingMessages(false);
      });

    return () => {
      active = false;
    };
  }, [activeId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [messages]);

  async function startNew() {
    setError('');
    try {
      const { data } = await api.post('/api/conversations', { title: 'New conversation' });
      setConversations((current) => [data.conversation, ...current]);
      setActiveId(data.conversation.id);
      setMessages([]);
      setDraft('');
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not start a new conversation.'));
    }
  }

  async function send(event) {
    event.preventDefault();
    setError('');

    const parsed = sendMessageSchema.safeParse({ content: draft });
    if (!parsed.success) {
      setFieldError(parsed.error.issues[0]?.message ?? 'Enter a message');
      return;
    }
    setFieldError('');
    setSending(true);

    try {
      const { data } = await api.post(`/api/conversations/${activeId}/messages`, parsed.data);
      setMessages((current) => [...current, data.message]);
      setDraft('');
      setConversations((current) =>
        current.map((conversation) =>
          conversation.id === activeId
            ? { ...conversation, updatedAt: data.message.createdAt }
            : conversation,
        ),
      );
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not send your message.'));
    } finally {
      setSending(false);
    }
  }

  if (booting) {
    return (
      <Card className="p-8 text-center text-slate-500 dark:text-slate-400">
        Loading your conversations…
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      <header>
        <p className="text-sm font-medium text-brand-600 dark:text-brand-300">AI Assistant</p>
        <h1 className="mt-1 text-3xl font-bold text-slate-900 dark:text-white">
          Ask your memories
        </h1>
        <p className="mt-2 text-slate-500 dark:text-slate-400">
          Your conversations stay private to your account.
        </p>
      </header>

      <Alert tone="info">
        Answers drawn from your memories are coming in the next sprint (LM-263–265). Your messages
        are saved now and will be picked up when the assistant goes live.
      </Alert>

      {error ? <Alert tone="error">{error}</Alert> : null}

      <div className="grid gap-4 lg:grid-cols-[16rem_1fr]">
        <Card className="flex max-h-[28rem] flex-col overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200/70 px-4 py-3 dark:border-white/10">
            <span className="text-sm font-semibold text-slate-700 dark:text-slate-200">
              Conversations
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={startNew}
              aria-label="Start a new conversation"
            >
              <Plus className="size-4" aria-hidden="true" />
              New
            </Button>
          </div>

          <div className="flex-1 space-y-1 overflow-y-auto p-2">
            {conversations.length === 0 ? (
              <p className="px-2 py-4 text-sm text-slate-500">No conversations yet.</p>
            ) : (
              conversations.map((conversation) => (
                <button
                  key={conversation.id}
                  type="button"
                  onClick={() => setActiveId(conversation.id)}
                  aria-current={conversation.id === activeId ? 'true' : undefined}
                  className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition ${
                    conversation.id === activeId
                      ? 'bg-brand-50 font-medium text-brand-800 dark:bg-brand-500/15 dark:text-brand-200'
                      : 'text-slate-600 hover:bg-surface-100 dark:text-slate-300 dark:hover:bg-white/5'
                  }`}
                >
                  <MessageCircle className="size-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{conversation.title}</span>
                </button>
              ))
            )}
          </div>
        </Card>

        <Card className="flex min-h-[28rem] flex-col overflow-hidden">
          <div
            role="log"
            aria-label="Conversation messages"
            className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5"
          >
            {loadingMessages ? (
              <p className="text-center text-sm text-slate-500">Loading messages…</p>
            ) : messages.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
                <Sparkles className="size-8 text-brand-500" aria-hidden="true" />
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  Start the conversation by asking about a memory.
                </p>
              </div>
            ) : (
              messages.map((message) => {
                const mine = message.role === 'user';
                return (
                  <div
                    key={message.id}
                    className={`flex gap-2.5 ${mine ? 'justify-end' : 'justify-start'}`}
                  >
                    {!mine ? (
                      <span className="mt-1 flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-100 text-brand-700 dark:bg-brand-500/20 dark:text-brand-200">
                        <Bot className="size-4" aria-hidden="true" />
                      </span>
                    ) : null}
                    <div
                      className={`max-w-[80%] rounded-2xl px-3.5 py-2.5 text-sm whitespace-pre-wrap ${
                        mine
                          ? 'bg-brand-600 text-white'
                          : 'bg-surface-100 text-slate-700 dark:bg-white/5 dark:text-slate-200'
                      }`}
                    >
                      {message.content}
                    </div>
                  </div>
                );
              })
            )}
            <div ref={endRef} />
          </div>

          <form onSubmit={send} className="border-t border-slate-200/70 p-3 dark:border-white/10" noValidate>
            {fieldError ? (
              <p className="mb-2 text-sm text-rose-600 dark:text-rose-400" role="alert">
                {fieldError}
              </p>
            ) : null}
            <div className="flex items-end gap-2">
              <label htmlFor="assistant-message" className="sr-only">
                Your message
              </label>
              <textarea
                id="assistant-message"
                rows={2}
                value={draft}
                onChange={(event) => {
                  setDraft(event.target.value);
                  if (fieldError) setFieldError('');
                }}
                placeholder="Ask about a person, place or date…"
                disabled={!activeId || sending}
                aria-invalid={Boolean(fieldError)}
                className="max-h-32 flex-1 resize-y rounded-xl border border-slate-300 bg-surface-0 px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-500/30 disabled:opacity-60 dark:border-white/15 dark:text-slate-100"
              />
              <Button type="submit" loading={sending} disabled={!activeId} aria-label="Send message">
                {!sending ? <Send className="size-4" aria-hidden="true" /> : null}
                Send
              </Button>
            </div>
          </form>
        </Card>
      </div>
    </div>
  );
}
