import { FastForward, RotateCcw } from 'lucide-react';
import type {
  BatterStatDTO,
  BowlerStatDTO,
  InsightsDTO,
  MatchSnapshotDTO,
  UserDTO,
} from '../types/cricket.ts';
import { HERO_STADIUM_URL } from '../types/cricket.ts';
import { TeamLogo } from './TeamLogo.tsx';

interface ScoreboardHeroProps {
  snapshot: MatchSnapshotDTO;
  wsStatus: 'connecting' | 'live' | 'reconnecting';
  user: UserDTO | null;
  adminBusy: boolean;
  onSimulateBall: (count: number) => void;
  onResetMatch: () => void;
}

function getBallStyle(outcome: string, isWicket: boolean): string {
  if (isWicket || outcome === 'W') {
    return 'bg-red-500/20 text-red-300 border-red-500/40';
  }
  if (outcome === '6') {
    return 'bg-emerald-500 text-[#05110C] border-emerald-400 font-bold';
  }
  if (outcome === '4') {
    return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40 font-semibold';
  }
  if (outcome === 'WD' || outcome === 'NB') {
    return 'bg-amber-500/15 text-amber-300 border-amber-500/35';
  }
  return 'bg-slate-800/80 text-slate-200 border-slate-700';
}

export function ScoreboardHero({
  snapshot,
  wsStatus,
  user,
  adminBusy,
  onSimulateBall,
  onResetMatch,
}: ScoreboardHeroProps) {
  const { match, scoreboard, playerStats, insights } = snapshot;
  const battingLogo =
    scoreboard.battingTeam === match.teamAShort ? match.teamALogo : match.teamBLogo;
  const bowlingLogo =
    scoreboard.bowlingTeam === match.teamAShort ? match.teamALogo : match.teamBLogo;

  const strikerStats: BatterStatDTO | undefined = playerStats.batters.find(
    (b) => b.playerName === scoreboard.striker,
  );
  const nonStrikerStats: BatterStatDTO | undefined = playerStats.batters.find(
    (b) => b.playerName === scoreboard.nonStriker,
  );
  const bowlerStats: BowlerStatDTO | undefined = playerStats.bowlers.find(
    (b) => b.playerName === scoreboard.bowler,
  );

  const probA = insights.winProbTeamA;
  const probB = insights.winProbTeamB;

  return (
    <section
      aria-label="Live match scoreboard"
      className="relative overflow-hidden rounded-2xl border border-slate-800 bg-[#0D1422]"
    >
      <img
        src={HERO_STADIUM_URL}
        alt="Cricket stadium under floodlights at night"
        referrerPolicy="no-referrer"
        className="absolute inset-0 w-full h-full object-cover opacity-28 pointer-events-none"
      />
      <div
        className="absolute inset-0 bg-gradient-to-r from-[#070B14]/95 via-[#070B14]/88 to-[#0B1424]/82 pointer-events-none"
        aria-hidden="true"
      />

      <div className="relative z-10 p-5 sm:p-7 lg:p-8">
        {/* Top match metadata line — unboxed typography */}
        <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-800/80">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:text-sm text-slate-300">
            <span className="inline-flex items-center gap-1.5 font-medium text-emerald-400">
              {match.status === 'live' && wsStatus === 'live' && (
                <span className="w-2 h-2 rounded-full bg-emerald-400" aria-hidden="true" />
              )}
              {match.status === 'live'
                ? wsStatus === 'reconnecting'
                  ? 'Reconnecting stream'
                  : 'Live'
                : match.status === 'completed'
                  ? 'Match Completed'
                  : 'Upcoming'}
            </span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span>{match.series}</span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span className="text-slate-400">{match.venue}</span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span className="text-slate-400 font-mono tabular-nums">
              Innings {scoreboard.currentInnings} of 2
            </span>
          </div>

          {user?.role === 'admin' && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={adminBusy || match.status !== 'live'}
                onClick={() => onSimulateBall(1)}
                className="px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#05110C] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <FastForward className="w-3.5 h-3.5" />
                Next Ball
              </button>
              <button
                type="button"
                disabled={adminBusy || match.status !== 'live'}
                onClick={() => onSimulateBall(6)}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-700 bg-slate-800/80 hover:bg-slate-700 disabled:opacity-50 text-white transition-colors whitespace-nowrap shrink-0"
              >
                Simulate Over
              </button>
              <button
                type="button"
                disabled={adminBusy}
                onClick={onResetMatch}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-slate-300 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset
              </button>
            </div>
          )}
        </div>

        {/* Main scoreboard layout */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 pt-6 items-start">
          {/* Left: Score & Teams */}
          <div className="lg:col-span-7 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-5">
              <div className="flex items-center gap-4">
                <TeamLogo
                  src={battingLogo}
                  short={scoreboard.battingTeam}
                  name={scoreboard.battingTeamName}
                  size="lg"
                />
                <div>
                  <div className="text-xs text-slate-400 font-medium">
                    Batting · vs {scoreboard.bowlingTeamName}
                  </div>
                  <h1 className="text-2xl sm:text-3xl font-semibold text-white tracking-tight">
                    {scoreboard.battingTeamName}
                  </h1>
                  <div className="text-xs text-slate-400 mt-0.5">{match.tossSummary}</div>
                </div>
              </div>

              <div className="sm:text-right">
                <div className="font-mono tabular-nums text-4xl sm:text-5xl font-bold text-white tracking-tight leading-none">
                  {scoreboard.runs}/{scoreboard.wickets}
                </div>
                <div className="font-mono tabular-nums text-sm text-slate-300 mt-2">
                  {scoreboard.overs} / {scoreboard.oversPerInnings}.0 overs
                </div>
              </div>
            </div>

            {scoreboard.winner && (
              <div className="rounded-xl bg-emerald-500/15 border border-emerald-500/35 px-4 py-2.5 text-sm font-medium text-emerald-200">
                {scoreboard.winner} — starting a fresh match shortly
              </div>
            )}

            {/* Key Match Rates Row */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-4 border-t border-slate-800/80">
              <div>
                <div className="text-xs text-slate-400">Current Run Rate</div>
                <div className="font-mono tabular-nums text-lg font-semibold text-white mt-0.5">
                  {scoreboard.crr.toFixed(2)}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">
                  {scoreboard.targetScore ? 'Required Rate' : 'Projected (Est.)'}
                </div>
                <div className="font-mono tabular-nums text-lg font-semibold text-emerald-400 mt-0.5">
                  {scoreboard.targetScore
                    ? scoreboard.rrr.toFixed(2)
                    : `${insights.projectedScore}`}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">
                  {scoreboard.targetScore ? `Target ${scoreboard.targetScore}` : 'Partnership'}
                </div>
                <div className="font-mono tabular-nums text-lg font-semibold text-white mt-0.5">
                  {scoreboard.targetScore
                    ? `Need ${scoreboard.runsNeeded ?? 0} (${scoreboard.ballsRemaining}b)`
                    : `${scoreboard.partnershipRuns} (${scoreboard.partnershipBalls}b)`}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Extras</div>
                <div className="font-mono tabular-nums text-lg font-semibold text-slate-200 mt-0.5">
                  {scoreboard.extras.total}
                  <span className="text-xs text-slate-400 font-normal ml-1.5">
                    wd {scoreboard.extras.wides} · nb {scoreboard.extras.noBalls}
                  </span>
                </div>
              </div>
            </div>

            {/* Estimated Win Probability Bar */}
            <div className="pt-2">
              <div className="flex items-center justify-between text-xs mb-1.5">
                <span className="text-slate-300 font-medium">
                  {match.teamAShort}{' '}
                  <span className="font-mono tabular-nums text-white">{probA}%</span>
                </span>
                <span className="text-slate-500">Win probability (estimate)</span>
                <span className="text-slate-300 font-medium">
                  <span className="font-mono tabular-nums text-white">{probB}%</span>{' '}
                  {match.teamBShort}
                </span>
              </div>
              <div
                className="h-2 w-full rounded-full bg-slate-800 overflow-hidden flex"
                role="img"
                aria-label={`Estimated win probability: ${match.teamAName} ${probA} percent, ${match.teamBName} ${probB} percent`}
              >
                <div
                  className="h-full bg-emerald-500 transition-transform duration-300"
                  style={{ width: `${probA}%` }}
                />
                <div
                  className="h-full bg-sky-500/80 transition-transform duration-300"
                  style={{ width: `${probB}%` }}
                />
              </div>
            </div>
          </div>

          {/* Right: Active Players on Crease & Recent Balls */}
          <div className="lg:col-span-5 lg:border-l lg:border-slate-800/80 lg:pl-7 space-y-5">
            {match.status !== 'completed' && (
              <div>
                <div className="text-xs font-medium text-slate-400 mb-2.5">At the Crease</div>
                <div className="space-y-2.5 text-sm">
                  <div className="flex items-center justify-between gap-3 py-1.5 border-b border-slate-800/60">
                    <div className="min-w-0 truncate font-medium text-white">
                      {scoreboard.striker} <span className="text-emerald-400">*</span>
                    </div>
                    <div className="font-mono tabular-nums text-slate-200 whitespace-nowrap">
                      {strikerStats?.runsScored ?? 0}
                      <span className="text-slate-400 text-xs ml-1">
                        ({strikerStats?.ballsFaced ?? 0})
                      </span>
                      <span className="text-slate-500 text-xs ml-2">
                        SR {(strikerStats?.strikeRate ?? 0).toFixed(0)}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-3 py-1.5 border-b border-slate-800/60">
                    <div className="min-w-0 truncate text-slate-300">
                      {scoreboard.nonStriker}
                    </div>
                    <div className="font-mono tabular-nums text-slate-300 whitespace-nowrap">
                      {nonStrikerStats?.runsScored ?? 0}
                      <span className="text-slate-400 text-xs ml-1">
                        ({nonStrikerStats?.ballsFaced ?? 0})
                      </span>
                      <span className="text-slate-500 text-xs ml-2">
                        SR {(nonStrikerStats?.strikeRate ?? 0).toFixed(0)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {match.status !== 'completed' && (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <div className="text-xs font-medium text-slate-400">Current Bowler</div>
                  <div className="flex items-center gap-2 text-xs text-slate-400">
                    <TeamLogo
                      src={bowlingLogo}
                      short={scoreboard.bowlingTeam}
                      name={scoreboard.bowlingTeamName}
                      size="sm"
                      className="w-5 h-5 rounded"
                    />
                    <span>{scoreboard.bowlingTeam}</span>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-3 py-1.5 text-sm border-b border-slate-800/60">
                  <span className="font-medium text-white truncate">{scoreboard.bowler}</span>
                  <span className="font-mono tabular-nums text-slate-200 whitespace-nowrap">
                    {bowlerStats?.wicketsTaken ?? 0}/{bowlerStats?.runsConceded ?? 0}
                    <span className="text-slate-400 text-xs ml-1.5">
                      ({bowlerStats?.overs ?? '0.0'})
                    </span>
                    <span className="text-slate-500 text-xs ml-2">
                      Econ {(bowlerStats?.economy ?? 0).toFixed(2)}
                    </span>
                  </span>
                </div>
              </div>
            )}

            <div>
              <div className="flex items-center justify-between text-xs text-slate-400 mb-2.5">
                <span>Recent Deliveries</span>
                <span className="font-mono tabular-nums">Seq #{scoreboard.lastSeq}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {scoreboard.recentBalls.length === 0 ? (
                  <span className="text-xs text-slate-500">Waiting for first delivery...</span>
                ) : (
                  scoreboard.recentBalls.slice(-10).map((b) => (
                    <div
                      key={b.seq}
                      title={`Over ${b.overLabel}: ${b.outcome}`}
                      className={`w-9 h-9 rounded-full border font-mono tabular-nums text-xs flex items-center justify-center ${getBallStyle(
                        b.outcome,
                        b.isWicket,
                      )}`}
                    >
                      {b.outcome}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
