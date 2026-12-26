import { ArrowRight, Star } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import {
  TEAM_DIRECTORY,
  type MatchListItem,
  type MatchSnapshotDTO,
  type UserDTO,
} from '../types/cricket.ts';
import { TeamLogo } from './TeamLogo.tsx';

interface OverviewSectionProps {
  matches: MatchListItem[];
  snapshot: MatchSnapshotDTO;
  user: UserDTO | null;
  onNavigate: (tab: 'overview' | 'live' | 'predictions' | 'leaderboard' | 'analytics') => void;
  onFavouritesUpdated: (user: UserDTO) => void;
  onOpenAuth: () => void;
}

function formatFixtureDate(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleString([], {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return 'Scheduled soon';
  }
}

export function OverviewSection({
  matches,
  snapshot,
  user,
  onNavigate,
  onFavouritesUpdated,
  onOpenAuth,
}: OverviewSectionProps) {
  const upcoming = matches.filter((m) => m.status === 'upcoming');
  const favs = user?.favouriteTeams ?? ['CS'];

  async function toggleFavourite(short: string) {
    if (!user) {
      onOpenAuth();
      return;
    }
    const next = favs.includes(short) ? favs.filter((t) => t !== short) : [...favs, short];
    try {
      const res = await apiRequest<{ user: UserDTO }>('/api/auth/favourites', {
        method: 'PUT',
        body: JSON.stringify({ teams: next }),
      });
      onFavouritesUpdated(res.user);
    } catch (err) {
      console.error('Failed to toggle favourite team:', err);
    }
  }

  return (
    <div className="space-y-8">
      {/* Quick Action Row */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <button
          type="button"
          onClick={() => onNavigate('predictions')}
          className="group rounded-2xl bg-[#0D1422] border border-slate-800 hover:border-emerald-500/50 p-5 text-left transition-colors"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold text-white">Over Predictions</h3>
            <ArrowRight className="w-4 h-4 text-slate-500 group-hover:text-emerald-400 transition-colors" />
          </div>
          <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
            Call the runs in the next over (0–5, 6–10, or 11+) before it begins to score up to 10 points.
          </p>
          <div className="font-mono tabular-nums text-xs text-emerald-400 mt-3">
            {snapshot.match.status === 'completed'
              ? 'Match completed · Predictions closed'
              : `Innings ${snapshot.match.currentInnings} · Next over open`}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('leaderboard')}
          className="group rounded-2xl bg-[#0D1422] border border-slate-800 hover:border-emerald-500/50 p-5 text-left transition-colors"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold text-white">Live Leaderboard</h3>
            <ArrowRight className="w-4 h-4 text-slate-500 group-hover:text-emerald-400 transition-colors" />
          </div>
          <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
            Track fan standings updated automatically at the end of every completed over.
          </p>
          <div className="font-mono tabular-nums text-xs text-emerald-400 mt-3">
            {snapshot.leaderboard[0]
              ? `Leader: ${snapshot.leaderboard[0].name} (${snapshot.leaderboard[0].totalPoints} pts)`
              : `${snapshot.leaderboard.length} fans ranked`}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('analytics')}
          className="group rounded-2xl bg-[#0D1422] border border-slate-800 hover:border-emerald-500/50 p-5 text-left transition-colors"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold text-white">AI Match Insights</h3>
            <ArrowRight className="w-4 h-4 text-slate-500 group-hover:text-emerald-400 transition-colors" />
          </div>
          <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
            Estimated win probability, projected innings total, scorecards, and key moments.
          </p>
          <div className="font-mono tabular-nums text-xs text-emerald-400 mt-3">
            Projected (Est.): {snapshot.insights.projectedScore} · {snapshot.match.teamAShort}{' '}
            {snapshot.insights.winProbTeamA}%
          </div>
        </button>
      </div>

      {/* Upcoming Matches & Favourite Teams */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-8 rounded-2xl bg-[#0D1422] border border-slate-800 p-5 sm:p-6">
          <div className="pb-4 border-b border-slate-800 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold text-white">Upcoming Matches</h2>
              <p className="text-xs text-slate-400 mt-0.5">Krikbuzz Premier League 2026 schedule</p>
            </div>
            <span className="font-mono tabular-nums text-xs text-slate-400">
              {upcoming.length} fixtures
            </span>
          </div>

          <div className="divide-y divide-slate-800/70">
            {upcoming.length === 0 ? (
              <div className="py-10 text-center text-sm text-slate-400">
                No upcoming fixtures scheduled right now.
              </div>
            ) : (
              upcoming.map((fixture) => (
                <div
                  key={fixture.id}
                  className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="flex items-center gap-4 min-w-0">
                    <div className="flex items-center -space-x-2 shrink-0">
                      <TeamLogo
                        src={fixture.teamALogo}
                        short={fixture.teamAShort}
                        name={fixture.teamAName}
                        size="sm"
                      />
                      <TeamLogo
                        src={fixture.teamBLogo}
                        short={fixture.teamBShort}
                        name={fixture.teamBName}
                        size="sm"
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-white truncate">
                        {fixture.teamAName} vs {fixture.teamBName}
                      </div>
                      <div className="text-xs text-slate-400 mt-0.5 truncate">
                        {fixture.venue} · {fixture.format}
                      </div>
                    </div>
                  </div>

                  <div className="sm:text-right shrink-0">
                    <div className="font-mono tabular-nums text-xs text-slate-200">
                      {formatFixtureDate(fixture.scheduledAt)}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">{fixture.tossSummary}</div>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="lg:col-span-4 rounded-2xl bg-[#0D1422] border border-slate-800 p-5 sm:p-6">
          <div className="pb-4 border-b border-slate-800">
            <h2 className="text-lg font-semibold text-white">Favourite Teams</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {user ? 'Tap a team to follow or unfollow' : 'Sign in to save your favourite clubs'}
            </p>
          </div>

          <div className="divide-y divide-slate-800/70">
            {TEAM_DIRECTORY.map((team) => {
              const isFav = favs.includes(team.short);
              return (
                <button
                  key={team.short}
                  type="button"
                  onClick={() => void toggleFavourite(team.short)}
                  className="w-full py-3.5 flex items-center justify-between gap-3 text-left hover:opacity-90 transition-opacity"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <TeamLogo src={team.logo} short={team.short} name={team.name} size="sm" />
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-white truncate">{team.name}</div>
                      <div className="text-xs text-slate-500">{team.city}</div>
                    </div>
                  </div>
                  <Star
                    className={`w-4 h-4 shrink-0 transition-colors ${
                      isFav ? 'fill-emerald-400 text-emerald-400' : 'text-slate-600'
                    }`}
                    aria-label={isFav ? `Unfollow ${team.name}` : `Follow ${team.name}`}
                  />
                </button>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
