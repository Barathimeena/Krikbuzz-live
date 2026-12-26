import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Send, Loader2, AlertCircle } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import {
  getAskConversationKey,
  shouldClearAskHistory,
} from '../lib/askMatchHistory.ts';

interface AskMatchPanelProps {
  matchId: string;
  matchResetKey?: number;
}

interface QAEntry {
  id: string;
  question: string;
  answer: string;
}

const SUGGESTIONS = [
  'Who is the top scorer?',
  'What is the current run rate?',
  'How many wickets have fallen?',
  'Who is bowling right now?',
  'Which player has the highest strike rate?',
];

const WELCOME_ENTRY: QAEntry = {
  id: 'welcome',
  question: 'What can I ask?',
  answer:
    'Ask anything about the live score, run rate, wickets, top batter, bowling figures, or chase target. Every answer uses verified match records only.',
};

export function AskMatchPanel({ matchId, matchResetKey = 0 }: AskMatchPanelProps) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<QAEntry[]>([WELCOME_ENTRY]);
  const conversationKey = getAskConversationKey(matchId, matchResetKey);
  const previousConversationKeyRef = useRef(conversationKey);
  const requestScopeRef = useRef(0);

  useEffect(() => {
    if (
      !shouldClearAskHistory(previousConversationKeyRef.current, conversationKey)
    ) {
      return;
    }

    previousConversationKeyRef.current = conversationKey;
    requestScopeRef.current += 1;
    setHistory([WELCOME_ENTRY]);
    setQuestion('');
    setError(null);
    setLoading(false);
  }, [conversationKey]);

  async function askQuestion(q: string) {
    const trimmed = q.trim();
    if (!trimmed || loading) return;
    setError(null);
    setLoading(true);
    const requestScope = requestScopeRef.current;
    try {
      const res = await apiRequest<{ answer: string }>(
        `/api/matches/${encodeURIComponent(matchId)}/ask`,
        {
          method: 'POST',
          body: JSON.stringify({ question: trimmed }),
        },
      );
      if (requestScope !== requestScopeRef.current) return;
      setHistory((prev) => [
        ...prev,
        { id: `${Date.now()}`, question: trimmed, answer: res.answer },
      ]);
      setQuestion('');
    } catch (err) {
      if (requestScope !== requestScopeRef.current) return;
      setError(err instanceof Error ? err.message : 'Unable to reach Ask the Match.');
    } finally {
      if (requestScope === requestScopeRef.current) {
        setLoading(false);
      }
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void askQuestion(question);
  }

  return (
    <section
      aria-label="Ask the Match AI assistant"
      className="rounded-2xl bg-[#0D1422] border border-slate-800 flex flex-col h-[460px]"
    >
      <div className="px-5 py-4 border-b border-slate-800">
        <h2 className="text-base font-semibold text-white">Ask the Match</h2>
        <p className="text-xs text-slate-400 mt-0.5">
          Grounded strictly in verified live match data
        </p>
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
        {history.map((item) => (
          <div key={item.id} className="space-y-1.5">
            <div className="text-xs font-medium text-emerald-400">{item.question}</div>
            <p className="text-sm text-slate-200 leading-relaxed bg-[#070B14] border border-slate-800/90 rounded-xl px-3.5 py-2.5">
              {item.answer}
            </p>
          </div>
        ))}
        {loading && (
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
            <span>Checking stored match stats...</span>
          </div>
        )}
      </div>

      <div className="p-4 border-t border-slate-800 space-y-3">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              disabled={loading}
              onClick={() => void askQuestion(s)}
              className="px-2.5 py-1 text-xs rounded-md bg-[#070B14] border border-slate-800 hover:border-slate-600 text-slate-300 hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              {s}
            </button>
          ))}
        </div>

        {error && (
          <div role="alert" className="flex items-start gap-2 text-xs text-red-300">
            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-red-400" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <label htmlFor="ask-match-input" className="sr-only">
            Ask a question about the match
          </label>
          <input
            id="ask-match-input"
            type="text"
            maxLength={400}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Who is the top scorer?"
            className="flex-1 min-w-0 rounded-lg bg-[#070B14] border border-slate-700 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 focus-visible:ring-2 focus-visible:ring-emerald-500/40"
          />
          <button
            type="submit"
            disabled={loading || !question.trim()}
            className="p-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-45 text-[#05110C] transition-colors shrink-0"
            aria-label="Ask question"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </section>
  );
}
