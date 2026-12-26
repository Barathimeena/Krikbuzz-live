import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertCircle, Clock, Send } from 'lucide-react';
import { ApiError, apiRequest } from '../lib/api.ts';
import type { ChatMessageDTO, UserDTO } from '../types/cricket.ts';

interface ChatPanelProps {
  matchId: string;
  messages: ChatMessageDTO[];
  user: UserDTO | null;
  onOpenAuth: () => void;
  onMessageSent: (msg: ChatMessageDTO) => void;
}

function formatClock(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function ChatPanel({
  matchId,
  messages,
  user,
  onOpenAuth,
  onMessageSent,
}: ChatPanelProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<{
    kind: 'rejected' | 'unavailable' | 'generic';
    message: string;
  } | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const sendingRef = useRef(false);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages.length]);

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    if (!user) {
      onOpenAuth();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed || sendingRef.current) return;

    sendingRef.current = true;
    setError(null);
    setSending(true);
    try {
      const res = await apiRequest<{ message: ChatMessageDTO }>(
        `/api/matches/${encodeURIComponent(matchId)}/chat`,
        {
          method: 'POST',
          body: JSON.stringify({ text: trimmed }),
        },
      );
      onMessageSent(res.message);
      setText('');
    } catch (err) {
      if (err instanceof ApiError && err.status === 422) {
        setError({
          kind: 'rejected',
          message: err.message || 'Message blocked for inappropriate or spam language.',
        });
      } else if (err instanceof ApiError && err.status === 503) {
        setError({
          kind: 'unavailable',
          message: err.message || 'Chat moderation is temporarily unavailable.',
        });
      } else {
        setError({
          kind: 'generic',
          message: err instanceof Error ? err.message : 'Unable to send message.',
        });
      }
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  return (
    <section
      aria-label="Live fan chat"
      className="rounded-2xl bg-[#0D1422] border border-slate-800 flex flex-col h-[460px]"
    >
      <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-white">Fan Community Chat</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Moderated automatically · Max 5 msgs / 10s
          </p>
        </div>
        <span className="font-mono tabular-nums text-xs text-slate-500">
          {messages.length} msgs
        </span>
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
        {messages.length === 0 ? (
          <div className="h-full flex items-center justify-center text-center text-xs text-slate-400 px-4">
            No messages yet. Start the match conversation with a cheer or tactical take.
          </div>
        ) : (
          messages.map((m) => {
            const isSelf = user && m.userId === user.id;
            return (
              <div key={m.id} className="space-y-0.5">
                <div className="flex items-center gap-2 text-xs">
                  <span className={`font-medium ${isSelf ? 'text-emerald-400' : 'text-slate-200'}`}>
                    {m.userName}
                  </span>
                  {m.userRole === 'admin' && (
                    <span className="text-amber-300/90">Admin</span>
                  )}
                  <span className="text-slate-600" aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-slate-500">
                    {formatClock(m.createdAt)}
                  </span>
                </div>
                <p className="text-sm text-slate-200 leading-snug break-words">{m.text}</p>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      <div className="p-4 border-t border-slate-800 space-y-2">
        {error &&
          (error.kind === 'unavailable' ? (
            <div
              role="alert"
              className="flex items-start gap-2 text-xs text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-lg p-2.5"
            >
              <Clock className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-400" aria-hidden="true" />
              <div className="space-y-0.5">
                <div className="font-semibold text-amber-300">
                  Moderation temporarily unavailable
                </div>
                <p>{error.message}</p>
                <p className="text-amber-200/80">
                  Your message was not posted. Please wait a moment and try sending it again.
                </p>
              </div>
            </div>
          ) : (
            <div
              role="alert"
              className="flex items-start gap-2 text-xs text-red-200 bg-red-500/10 border border-red-500/30 rounded-lg p-2.5"
            >
              <AlertCircle
                className="w-3.5 h-3.5 shrink-0 mt-0.5 text-red-400"
                aria-hidden="true"
              />
              <div className="space-y-0.5">
                {error.kind === 'rejected' && (
                  <div className="font-semibold text-red-300">Message blocked</div>
                )}
                <p>{error.message}</p>
              </div>
            </div>
          ))}

        {!user ? (
          <button
            type="button"
            onClick={onOpenAuth}
            className="w-full py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm font-medium text-white transition-colors"
          >
            Sign in to join fan chat
          </button>
        ) : (
          <form onSubmit={handleSend} className="flex items-center gap-2">
            <label htmlFor="fan-chat-input" className="sr-only">
              Chat message
            </label>
            <input
              id="fan-chat-input"
              type="text"
              maxLength={300}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="React to the latest ball..."
              className="flex-1 min-w-0 rounded-lg bg-[#070B14] border border-slate-700 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 focus-visible:ring-2 focus-visible:ring-emerald-500/40"
            />
            <button
              type="submit"
              disabled={sending || !text.trim()}
              className="p-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-45 text-[#05110C] transition-colors shrink-0"
              aria-label="Send message"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        )}
      </div>
    </section>
  );
}
