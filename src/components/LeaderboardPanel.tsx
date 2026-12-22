import { Fragment, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { LeaderboardEntryDTO } from '../types/cricket.ts';

interface LeaderboardPanelProps {
  entries: LeaderboardEntryDTO[];
  currentUserId?: number;
}

export function LeaderboardPanel({ entries, currentUserId }: LeaderboardPanelProps) {
  const [expandedUserId, setExpandedUserId] = useState<number | null>(null);

  return (
    <section
      aria-label="Live fan leaderboard"
      className="rounded-2xl bg-[#0D1422] border border-slate-800 p-5 sm:p-6"
    >
      <div className="pb-4 border-b border-slate-800 flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-white">Live Leaderboard</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Automatically rescored after every completed over
          </p>
        </div>
        <span className="font-mono tabular-nums text-xs text-slate-400">
          {entries.length} {entries.length === 1 ? 'fan' : 'fans'}
        </span>
      </div>

      {entries.length === 0 ? (
        <div className="py-10 text-center text-sm text-slate-400">
          No fan predictions scored yet. Submit a pick for the next over to claim #1.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-xs text-slate-400">
                <th className="py-2.5 pr-3 font-medium w-12">Rank</th>
                <th className="py-2.5 px-3 font-medium">Fan</th>
                <th className="py-2.5 px-3 font-medium text-right">Correct</th>
                <th className="py-2.5 px-3 font-medium text-right">Points</th>
                <th className="py-2.5 pl-2 font-medium w-8" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {entries.map((row) => {
                const isMe = row.userId === currentUserId;
                const isOpen = expandedUserId === row.userId;
                return (
                  <Fragment key={row.userId}>
                    <tr
                      className={`transition-colors hover:bg-slate-800/40 ${
                        isMe ? 'bg-emerald-500/8' : ''
                      }`}
                    >
                      <td className="py-3 pr-3 font-mono tabular-nums font-semibold text-slate-300">
                        #{row.rank}
                      </td>
                      <td className="py-3 px-3">
                        <span className={`font-medium ${isMe ? 'text-emerald-300' : 'text-white'}`}>
                          {row.name}
                        </span>
                        {isMe && (
                          <span className="text-xs text-emerald-400/80 ml-2">You</span>
                        )}
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums text-right text-slate-300">
                        {row.correctPredictions}/{row.totalPredictions}
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums text-right font-semibold text-emerald-400">
                        {row.totalPoints}
                      </td>
                      <td className="py-3 pl-2 text-right">
                        <button
                          type="button"
                          onClick={() => setExpandedUserId(isOpen ? null : row.userId)}
                          className="p-1 rounded text-slate-400 hover:text-white transition-colors"
                          aria-expanded={isOpen}
                          aria-label={`Toggle prediction history for ${row.name}`}
                        >
                          {isOpen ? (
                            <ChevronUp className="w-4 h-4" />
                          ) : (
                            <ChevronDown className="w-4 h-4" />
                          )}
                        </button>
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className="bg-[#070B14]/70">
                        <td colSpan={5} className="px-4 py-3">
                          {row.history.length === 0 ? (
                            <span className="text-xs text-slate-500">No prediction history yet.</span>
                          ) : (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                              {row.history.map((h) => (
                                <div
                                  key={h.id}
                                  className="flex items-center justify-between gap-2 py-1.5 px-2.5 rounded-lg bg-[#0D1422] border border-slate-800/80"
                                >
                                  <span className="font-mono tabular-nums text-slate-300">
                                    Inn {h.innings} · Ov {h.over} · Pick {h.bucket}
                                  </span>
                                  <span className="font-mono tabular-nums text-slate-400">
                                    {h.actualRuns !== null ? `${h.actualRuns} runs` : 'Pending'}
                                    {h.pointsAwarded !== null && (
                                      <span
                                        className={`ml-2 font-semibold ${
                                          h.pointsAwarded === 10
                                            ? 'text-emerald-400'
                                            : h.pointsAwarded === 3
                                              ? 'text-amber-300'
                                              : 'text-slate-500'
                                        }`}
                                      >
                                        +{h.pointsAwarded}
                                      </span>
                                    )}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
