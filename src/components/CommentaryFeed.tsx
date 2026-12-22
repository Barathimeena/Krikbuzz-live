import { useMemo, useState } from 'react';
import { Languages } from 'lucide-react';
import type { DeliveryDTO } from '../types/cricket.ts';

interface CommentaryFeedProps {
  deliveries: DeliveryDTO[];
  language: 'en' | 'ta';
  onLanguageChange: (lang: 'en' | 'ta') => void;
}

type FilterKey = 'all' | 'boundaries' | 'wickets' | 'extras';

function outcomeBadgeClass(outcome: string, isWicket: boolean): string {
  if (isWicket || outcome === 'W') {
    return 'bg-red-500/20 text-red-300 border-red-500/40';
  }
  if (outcome === '6') {
    return 'bg-emerald-500 text-[#05110C] border-emerald-400 font-bold';
  }
  if (outcome === '4') {
    return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40 font-semibold';
  }
  if (outcome === 'WD' || outcome === 'NB' || outcome === 'B' || outcome === 'LB') {
    return 'bg-amber-500/15 text-amber-300 border-amber-500/35';
  }
  return 'bg-slate-800/80 text-slate-200 border-slate-700';
}

export function CommentaryFeed({
  deliveries,
  language,
  onLanguageChange,
}: CommentaryFeedProps) {
  const [filter, setFilter] = useState<FilterKey>('all');

  const filtered = useMemo(() => {
    const ordered = [...deliveries].sort((a, b) => b.seq - a.seq);
    if (filter === 'boundaries') {
      return ordered.filter((d) => d.outcome === '4' || d.outcome === '6');
    }
    if (filter === 'wickets') {
      return ordered.filter((d) => d.isWicket);
    }
    if (filter === 'extras') {
      return ordered.filter((d) => d.extraType !== null);
    }
    return ordered;
  }, [deliveries, filter]);

  return (
    <section
      aria-label="Ball-by-ball commentary"
      className="rounded-2xl bg-[#0D1422] border border-slate-800 p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800">
        <div>
          <h2 className="text-lg font-semibold text-white">Ball-by-Ball Commentary</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Latest delivery first · Sequence-ordered stream
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#070B14] border border-slate-800">
            {(
              [
                ['all', 'All'],
                ['boundaries', '4s & 6s'],
                ['wickets', 'Wickets'],
                ['extras', 'Extras'],
              ] as [FilterKey, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  filter === key
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#070B14] border border-slate-800">
            <Languages className="w-3.5 h-3.5 text-slate-400 ml-1.5" aria-hidden="true" />
            <button
              type="button"
              onClick={() => onLanguageChange('en')}
              className={`px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                language === 'en' ? 'bg-emerald-500 text-[#05110C]' : 'text-slate-400 hover:text-white'
              }`}
            >
              English
            </button>
            <button
              type="button"
              onClick={() => onLanguageChange('ta')}
              className={`px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                language === 'ta' ? 'bg-emerald-500 text-[#05110C]' : 'text-slate-400 hover:text-white'
              }`}
            >
              தமிழ்
            </button>
          </div>
        </div>
      </div>

      <div className="divide-y divide-slate-800/70 max-h-[540px] overflow-y-auto pr-1">
        {filtered.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-400">
            No deliveries match this filter yet.
          </div>
        ) : (
          filtered.map((ball) => {
            const text = language === 'ta' ? ball.commentaryTa : ball.commentaryEn;
            return (
              <article
                key={ball.seq}
                className="py-4 flex items-start gap-4 animate-ball-in"
              >
                <div className="flex flex-col items-center gap-1.5 w-12 shrink-0">
                  <div className="font-mono tabular-nums text-xs text-slate-400">
                    {ball.overLabel}
                  </div>
                  <div
                    className={`w-9 h-9 rounded-full border font-mono tabular-nums text-xs flex items-center justify-center ${outcomeBadgeClass(
                      ball.outcome,
                      ball.isWicket,
                    )}`}
                  >
                    {ball.outcome}
                  </div>
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-400 mb-1">
                    <span className="font-medium text-slate-200">{ball.bowler}</span>
                    <span>to</span>
                    <span className="font-medium text-slate-200">{ball.batter}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums text-slate-300">
                      {ball.scoreAfter}/{ball.wicketsAfter}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">#{ball.seq}</span>
                    {ball.aiCommentaryStatus === 'generated' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-emerald-400/90">AI commentary</span>
                      </>
                    )}
                  </div>
                  <p className="text-sm text-slate-100 leading-relaxed">{text}</p>
                </div>
              </article>
            );
          })
        )}
      </div>
    </section>
  );
}
