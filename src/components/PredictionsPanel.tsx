import { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Lock } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { getRovingButtonIndex } from '../lib/a11y.ts';
import { isPredictionOpenForOver } from '../lib/cricketEngine.ts';
import type {
  MatchSnapshotDTO,
  PredictionBucket,
  PredictionDTO,
  UserDTO,
} from '../types/cricket.ts';

interface PredictionsPanelProps {
  snapshot: MatchSnapshotDTO;
  user: UserDTO | null;
  onOpenAuth: () => void;
  onPredictionSubmitted: (pred: PredictionDTO) => void;
}

const BUCKET_OPTIONS: { value: PredictionBucket; label: string; hint: string }[] = [
  { value: '0-5', label: '0–5 runs', hint: 'Tight over or wicket' },
  { value: '6-10', label: '6–10 runs', hint: 'Steady scoring over' },
  { value: '11+', label: '11+ runs', hint: 'Big hitting over' },
];

export function PredictionsPanel({
  snapshot,
  user,
  onOpenAuth,
  onPredictionSubmitted,
}: PredictionsPanelProps) {
  const { match, scoreboard, userPredictions, deliveries } = snapshot;
  const isCompleted = match.status === 'completed';
  const maxLegalBalls = match.oversPerInnings * 6;
  const isInningsFinished =
    scoreboard.legalBalls >= maxLegalBalls || scoreboard.wickets >= 10;
  const currentOverStarted = Math.floor(scoreboard.legalBalls / 6) + 1;
  const currentOverDisplay = Math.min(match.oversPerInnings, currentOverStarted);
  const hasDeliveryForOver = (overNum: number) =>
    deliveries.some((d) => d.innings === match.currentInnings && d.over === overNum - 1) ||
    (overNum === 1 && scoreboard.recentBalls.length > 0);
  const nextOpenOver =
    scoreboard.legalBalls === 0 && !hasDeliveryForOver(1)
      ? 1
      : Math.min(match.oversPerInnings, currentOverStarted + 1);
  const canPredictNextOver =
    !isCompleted &&
    !isInningsFinished &&
    isPredictionOpenForOver(
      match.status,
      match.currentInnings,
      match.currentInnings,
      scoreboard.legalBalls,
      nextOpenOver,
      match.oversPerInnings,
      hasDeliveryForOver(nextOpenOver),
    ).open;
  const overStatusLabel =
    match.status === 'completed'
      ? `Match completed (${scoreboard.overs}/${match.oversPerInnings}.0 ov)`
      : match.status === 'upcoming'
        ? `Innings ${match.currentInnings} · Not started`
        : isInningsFinished
          ? `Innings ${match.currentInnings} finished (${scoreboard.overs}/${match.oversPerInnings}.0 ov)`
          : scoreboard.legalBalls === 0 && !hasDeliveryForOver(1)
            ? `Innings ${match.currentInnings} · Ready for Over 1`
            : `Innings ${match.currentInnings} · Over ${currentOverDisplay} in progress`;

  const [selectedOver, setSelectedOver] = useState<number>(nextOpenOver);
  const [bucket, setBucket] = useState<PredictionBucket>('6-10');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const overButtonRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    setSelectedOver((prev) => (prev < nextOpenOver ? nextOpenOver : prev));
  }, [nextOpenOver]);

  const overOptions: number[] = [];
  for (let o = nextOpenOver; o <= Math.min(match.oversPerInnings, nextOpenOver + 3); o++) {
    overOptions.push(o);
  }

  const existingForSelected = userPredictions.find(
    (p) => p.innings === match.currentInnings && p.over === selectedOver,
  );

  async function handleSubmit() {
    if (!user) {
      onOpenAuth();
      return;
    }
    setError(null);
    setSuccess(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{ prediction: PredictionDTO }>(
        `/api/matches/${encodeURIComponent(match.id)}/predictions`,
        {
          method: 'POST',
          body: JSON.stringify({
            innings: match.currentInnings,
            over: selectedOver,
            bucket,
          }),
        },
      );
      onPredictionSubmitted(res.prediction);
      setSuccess(`Locked in ${bucket} runs for Innings ${match.currentInnings}, Over ${selectedOver}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit prediction.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section
      aria-label="Over predictions"
      className="rounded-2xl bg-[#0D1422] border border-slate-800 p-5 sm:p-6 space-y-5"
    >
      <div className="pb-4 border-b border-slate-800 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-white">Predict the Next Over</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Exact bucket: 10 pts · Adjacent bucket: 3 pts · Miss: 0 pts
          </p>
        </div>
        <div className="font-mono tabular-nums text-xs text-slate-400">
          {overStatusLabel}
        </div>
      </div>

      {isCompleted ? (
        <div className="flex items-center gap-2.5 text-sm text-slate-300 py-3">
          <Lock className="w-4 h-4 text-slate-400" />
          <span>Match completed — predictions are closed.</span>
        </div>
      ) : !user ? (
        <div className="rounded-xl bg-[#070B14] border border-slate-800 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="text-sm font-medium text-white">Sign in to lock your prediction</div>
            <p className="text-xs text-slate-400 mt-1">
              One entry per over before the first ball is bowled. Climb the live leaderboard.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenAuth}
            className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#05110C] font-semibold text-sm transition-colors whitespace-nowrap shrink-0"
          >
            Sign In
          </button>
        </div>
      ) : !canPredictNextOver ? (
        <div className="flex items-center gap-2.5 text-sm text-slate-300 py-3">
          <Lock className="w-4 h-4 text-slate-400" />
          <span>No upcoming overs are currently open for prediction in this innings.</span>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-slate-400 mr-1">Target over:</span>
            {overOptions.map((o, idx) => {
              const saved = userPredictions.find(
                (p) => p.innings === match.currentInnings && p.over === o,
              );
              return (
                <button
                  key={o}
                  ref={(el) => {
                    overButtonRefs.current[idx] = el;
                  }}
                  type="button"
                  onKeyDown={(e) => {
                    const nextIdx = getRovingButtonIndex(idx, overOptions.length, e.key);
                    if (nextIdx !== null) {
                      e.preventDefault();
                      overButtonRefs.current[nextIdx]?.focus();
                    }
                  }}
                  onClick={() => {
                    setSelectedOver(o);
                    setError(null);
                    setSuccess(null);
                  }}
                  className={`px-3 py-1.5 text-xs font-mono tabular-nums rounded-lg border transition-colors whitespace-nowrap focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 ${
                    selectedOver === o
                      ? 'bg-slate-800 border-emerald-500 text-white'
                      : 'bg-[#070B14] border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Over {o}
                  {saved ? ` (${saved.bucket})` : ''}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {BUCKET_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                disabled={Boolean(existingForSelected)}
                onClick={() => setBucket(opt.value)}
                className={`rounded-xl border p-4 text-left transition-colors disabled:opacity-60 ${
                  bucket === opt.value
                    ? 'border-emerald-500 bg-emerald-500/10'
                    : 'border-slate-800 bg-[#070B14] hover:border-slate-700'
                }`}
              >
                <div className="font-mono tabular-nums text-base font-semibold text-white">
                  {opt.label}
                </div>
                <div className="text-xs text-slate-400 mt-1">{opt.hint}</div>
              </button>
            ))}
          </div>

          {error && (
            <div role="alert" className="flex items-start gap-2 text-xs text-red-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
              <span>{error}</span>
            </div>
          )}

          {success && (
            <div className="flex items-start gap-2 text-xs text-emerald-300">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
              <span>{success}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            {existingForSelected ? (
              <span className="text-xs text-emerald-300">
                Locked: {existingForSelected.bucket} runs for Innings {existingForSelected.innings}, Over{' '}
                {existingForSelected.over}
              </span>
            ) : (
              <span className="text-xs text-slate-400">
                {selectedOver === 1
                  ? 'Over 1 locks automatically when the first delivery is bowled.'
                  : `Over ${selectedOver} locks automatically when Over ${selectedOver - 1} finishes.`}
              </span>
            )}
            <button
              type="button"
              disabled={submitting || Boolean(existingForSelected)}
              onClick={handleSubmit}
              className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#05110C] font-semibold text-sm transition-colors whitespace-nowrap shrink-0"
            >
              {submitting
                ? 'Submitting...'
                : existingForSelected
                  ? 'Prediction Locked'
                  : `Submit Over ${selectedOver} Pick`}
            </button>
          </div>
        </div>
      )}

      {/* User prediction history */}
      {user && (
        <div className="pt-4 border-t border-slate-800">
          <h3 className="text-sm font-semibold text-white mb-3">Your Prediction History</h3>
          {userPredictions.length === 0 ? (
            <p className="text-xs text-slate-400">
              No predictions submitted yet in this match. Pick the next over above to start earning points.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    <th className="py-2 pr-3 font-medium">Over</th>
                    <th className="py-2 px-3 font-medium">Pick</th>
                    <th className="py-2 px-3 font-medium text-right">Actual Runs</th>
                    <th className="py-2 pl-3 font-medium text-right">Points</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {userPredictions.map((p) => (
                    <tr key={p.id}>
                      <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-200">
                        Inn {p.innings} · Ov {p.over}
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-white">{p.bucket}</td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-right text-slate-300">
                        {p.actualRuns !== null ? p.actualRuns : 'Pending'}
                      </td>
                      <td className="py-2.5 pl-3 font-mono tabular-nums text-right">
                        {p.pointsAwarded === null ? (
                          <span className="text-slate-500">Live</span>
                        ) : p.pointsAwarded === 10 ? (
                          <span className="text-emerald-400 font-semibold">+10</span>
                        ) : p.pointsAwarded === 3 ? (
                          <span className="text-amber-300 font-medium">+3</span>
                        ) : (
                          <span className="text-slate-400">0</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
