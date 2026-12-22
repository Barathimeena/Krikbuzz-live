import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { MatchSnapshotDTO } from '../types/cricket.ts';

interface AnalyticsViewProps {
  snapshot: MatchSnapshotDTO;
}

export function AnalyticsView({ snapshot }: AnalyticsViewProps) {
  const { match, scoreboard, insights, innings, allPlayerStats, overProgression } = snapshot;

  const battersInn = allPlayerStats.batters
    .filter((b) => b.inningsNumber === match.currentInnings)
    .sort((a, b) => a.battingOrder - b.battingOrder);

  const bowlersInn = allPlayerStats.bowlers
    .filter((b) => b.inningsNumber === match.currentInnings)
    .sort((a, b) => b.wicketsTaken - a.wicketsTaken || a.economy - b.economy);

  const completedInnings = innings.filter((i) => i.summaryHighlights.length > 0);

  return (
    <div className="space-y-6">
      {/* Top Insights Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="lg:col-span-2 rounded-2xl bg-[#0D1422] border border-slate-800 p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-white">Win Probability Estimate</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Statistical estimate updated after every delivery — not a guaranteed outcome
              </p>
            </div>
            <div className="text-right">
              <div className="text-xs text-slate-400">Projected Score (Est.)</div>
              <div className="font-mono tabular-nums text-2xl font-bold text-emerald-400">
                {insights.projectedScore}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 py-2">
            <div>
              <div className="text-xs text-slate-400">{match.teamAName}</div>
              <div className="font-mono tabular-nums text-3xl font-bold text-emerald-400 mt-1">
                {insights.winProbTeamA}%
              </div>
            </div>
            <div className="text-right">
              <div className="text-xs text-slate-400">{match.teamBName}</div>
              <div className="font-mono tabular-nums text-3xl font-bold text-sky-400 mt-1">
                {insights.winProbTeamB}%
              </div>
            </div>
          </div>

          <div className="h-3 w-full rounded-full bg-slate-800 overflow-hidden flex">
            <div
              className="h-full bg-emerald-500 transition-transform duration-300"
              style={{ width: `${insights.winProbTeamA}%` }}
            />
            <div
              className="h-full bg-sky-500 transition-transform duration-300"
              style={{ width: `${insights.winProbTeamB}%` }}
            />
          </div>

          <div className="pt-2 border-t border-slate-800 space-y-2">
            <div className="text-xs font-medium text-slate-400">Key Factors</div>
            <ul className="space-y-1.5 text-sm text-slate-200">
              {insights.factors.length === 0 ? (
                <li className="text-slate-400 text-xs">Gathering delivery data for factor analysis.</li>
              ) : (
                insights.factors.map((f, i) => (
                  <li key={i} className="leading-relaxed">
                    {f}
                  </li>
                ))
              )}
            </ul>
          </div>
        </section>

        {/* Match Highlights */}
        <section className="rounded-2xl bg-[#0D1422] border border-slate-800 p-6 space-y-4">
          <div className="pb-3 border-b border-slate-800">
            <h2 className="text-lg font-semibold text-white">Key Moments</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Important boundaries and wickets captured live
            </p>
          </div>

          {completedInnings.map((inn) => (
            <div key={inn.inningsNumber} className="pb-3 border-b border-slate-800/70 space-y-1.5">
              <div className="text-xs font-medium text-emerald-400">
                Innings {inn.inningsNumber} Highlights ({inn.battingTeam})
              </div>
              <ul className="space-y-1 text-xs text-slate-200">
                {inn.summaryHighlights.map((line, idx) => (
                  <li key={idx}>{line}</li>
                ))}
              </ul>
            </div>
          ))}

          <div className="space-y-2.5 max-h-[260px] overflow-y-auto pr-1">
            {insights.highlights.length === 0 ? (
              <p className="text-xs text-slate-400">Waiting for first boundary or wicket.</p>
            ) : (
              insights.highlights.slice(0, 6).map((h) => (
                <div key={h.seq} className="pb-2.5 border-b border-slate-800/60 last:border-0">
                  <div className="flex items-center justify-between text-xs mb-0.5">
                    <span
                      className={`font-medium ${
                        h.type === 'wicket'
                          ? 'text-red-400'
                          : h.type === 'six'
                            ? 'text-emerald-400'
                            : 'text-sky-300'
                      }`}
                    >
                      {h.label}
                    </span>
                    <span className="font-mono tabular-nums text-slate-500">Ov {h.over}</span>
                  </div>
                  <p className="text-xs text-slate-200 leading-snug">{h.description}</p>
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-2xl bg-[#0D1422] border border-slate-800 p-6">
          <h3 className="text-base font-semibold text-white">Cumulative Score Progression</h3>
          <p className="text-xs text-slate-400 mt-0.5 mb-5">Total runs scored by over</p>
          <div className="h-60 w-full">
            {overProgression.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                Chart updates after the first completed deliveries.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={overProgression}>
                  <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" />
                  <XAxis dataKey="over" stroke="#94a3b8" fontSize={12} />
                  <YAxis stroke="#94a3b8" fontSize={12} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#070B14',
                      borderColor: '#1e293b',
                      borderRadius: 10,
                      color: '#f1f5f9',
                      fontSize: 12,
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="innings1"
                    name={`${match.teamAShort} (Inn 1)`}
                    stroke="#10B981"
                    strokeWidth={2.5}
                    dot={{ r: 3 }}
                  />
                  <Line
                    type="monotone"
                    dataKey="innings2"
                    name={`${match.teamBShort} (Inn 2)`}
                    stroke="#38BDF8"
                    strokeWidth={2.5}
                    dot={{ r: 3 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>
        </section>

        <section className="rounded-2xl bg-[#0D1422] border border-slate-800 p-6">
          <h3 className="text-base font-semibold text-white">Runs per Over</h3>
          <p className="text-xs text-slate-400 mt-0.5 mb-5">Over-by-over scoring momentum</p>
          <div className="h-60 w-full">
            {overProgression.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                Chart updates after the first completed deliveries.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={overProgression}>
                  <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" />
                  <XAxis dataKey="over" stroke="#94a3b8" fontSize={12} />
                  <YAxis stroke="#94a3b8" fontSize={12} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#070B14',
                      borderColor: '#1e293b',
                      borderRadius: 10,
                      color: '#f1f5f9',
                      fontSize: 12,
                    }}
                  />
                  <Bar
                    dataKey={match.currentInnings === 1 ? 'runs1' : 'runs2'}
                    name={`${scoreboard.battingTeam} Runs`}
                    fill="#10B981"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </section>
      </div>

      {/* Player Analytics Tables */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-2xl bg-[#0D1422] border border-slate-800 p-6">
          <h3 className="text-base font-semibold text-white mb-1">
            Batting Scorecard — {scoreboard.battingTeamName}
          </h3>
          <p className="text-xs text-slate-400 mb-4">Innings {match.currentInnings} · Live stats</p>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-800 text-xs text-slate-400">
                  <th className="py-2 pr-3 font-medium">Batter</th>
                  <th className="py-2 px-2 font-medium text-right">R</th>
                  <th className="py-2 px-2 font-medium text-right">B</th>
                  <th className="py-2 px-2 font-medium text-right">4s</th>
                  <th className="py-2 px-2 font-medium text-right">6s</th>
                  <th className="py-2 pl-2 font-medium text-right">SR</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {battersInn.map((b) => (
                  <tr key={b.id}>
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-white">
                        {b.playerName}
                        {b.playerName === scoreboard.striker && (
                          <span className="text-emerald-400 ml-1">*</span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500">
                        {b.isOut ? b.dismissalText : 'not out'}
                      </div>
                    </td>
                    <td className="py-2.5 px-2 font-mono tabular-nums text-right font-semibold text-white">
                      {b.runsScored}
                    </td>
                    <td className="py-2.5 px-2 font-mono tabular-nums text-right text-slate-300">
                      {b.ballsFaced}
                    </td>
                    <td className="py-2.5 px-2 font-mono tabular-nums text-right text-slate-400">
                      {b.fours}
                    </td>
                    <td className="py-2.5 px-2 font-mono tabular-nums text-right text-slate-400">
                      {b.sixes}
                    </td>
                    <td className="py-2.5 pl-2 font-mono tabular-nums text-right text-emerald-400">
                      {b.strikeRate.toFixed(1)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="rounded-2xl bg-[#0D1422] border border-slate-800 p-6">
          <h3 className="text-base font-semibold text-white mb-1">
            Bowling Figures — {scoreboard.bowlingTeamName}
          </h3>
          <p className="text-xs text-slate-400 mb-4">Innings {match.currentInnings} · Economy & wickets</p>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-800 text-xs text-slate-400">
                  <th className="py-2 pr-3 font-medium">Bowler</th>
                  <th className="py-2 px-2 font-medium text-right">O</th>
                  <th className="py-2 px-2 font-medium text-right">R</th>
                  <th className="py-2 px-2 font-medium text-right">W</th>
                  <th className="py-2 pl-2 font-medium text-right">Econ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {bowlersInn.map((bw) => (
                  <tr key={bw.id}>
                    <td className="py-2.5 pr-3 font-medium text-white">
                      {bw.playerName}
                      {bw.playerName === scoreboard.bowler && (
                        <span className="text-emerald-400 ml-1">*</span>
                      )}
                    </td>
                    <td className="py-2.5 px-2 font-mono tabular-nums text-right text-slate-300">
                      {bw.overs}
                    </td>
                    <td className="py-2.5 px-2 font-mono tabular-nums text-right text-slate-300">
                      {bw.runsConceded}
                    </td>
                    <td className="py-2.5 px-2 font-mono tabular-nums text-right font-semibold text-emerald-400">
                      {bw.wicketsTaken}
                    </td>
                    <td className="py-2.5 pl-2 font-mono tabular-nums text-right text-slate-200">
                      {bw.economy.toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
