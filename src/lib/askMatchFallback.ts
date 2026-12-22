interface BatterRecord {
  innings: number;
  name: string;
  team: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissal: string | null;
}

interface BowlerRecord {
  innings: number;
  name: string;
  team: string;
  overs: string;
  runsConceded: number;
  wickets: number;
  economy: number;
}

interface ScoreboardRecord {
  status: string;
  currentInnings: number;
  oversPerInnings: number;
  battingTeam: string;
  battingTeamName: string;
  bowlingTeam: string;
  bowlingTeamName: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  crr: number;
  rrr: number;
  targetScore: number | null;
  runsNeeded: number | null;
  ballsRemaining: number;
  bowler: string;
  winner: string | null;
}

const UNAVAILABLE_MESSAGE =
  'That information is unavailable in the stored match data. I can answer questions about the current score, wickets, overs, run rate, top scorer, bowling figures, current innings, and match status.';

const UNSUPPORTED_TOPIC_PATTERN =
  /\b(weather|temperature|rain|forecast|humidity|pitch\s+report|umpire|referee|crowd|attendance|ticket|broadcast|channel|head[\s-]+to[\s-]+head|last\s+year|history|world\s+cup|injury|injured|salary|auction|ranking|icc|age|birthday|height|wife|coach|net\s+worth|tomorrow|yesterday|who\s+will\s+win|guarantee|betting|odds|fantasy)\b/i;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function asFiniteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function parseScoreboard(value: unknown): ScoreboardRecord | null {
  const rec = asRecord(value);
  if (!rec) return null;

  const runs = asFiniteNumber(rec['runs']);
  const wickets = asFiniteNumber(rec['wickets']);
  const legalBalls = asFiniteNumber(rec['legalBalls']);
  const overs = asString(rec['overs']);
  const crr = asFiniteNumber(rec['crr']);
  const rrr = asFiniteNumber(rec['rrr']) ?? 0;
  const currentInnings = asFiniteNumber(rec['currentInnings']) ?? 1;
  const oversPerInnings = asFiniteNumber(rec['oversPerInnings']) ?? 20;
  const ballsRemaining = asFiniteNumber(rec['ballsRemaining']) ?? Math.max(0, oversPerInnings * 6 - (legalBalls ?? 0));

  if (runs === null || wickets === null || legalBalls === null || !overs || crr === null) {
    return null;
  }

  return {
    status: asString(rec['status']) ?? 'unknown',
    currentInnings,
    oversPerInnings,
    battingTeam: asString(rec['battingTeam']) ?? '',
    battingTeamName: asString(rec['battingTeamName']) ?? asString(rec['battingTeam']) ?? 'The batting team',
    bowlingTeam: asString(rec['bowlingTeam']) ?? '',
    bowlingTeamName: asString(rec['bowlingTeamName']) ?? asString(rec['bowlingTeam']) ?? 'The bowling team',
    runs,
    wickets,
    legalBalls,
    overs,
    crr,
    rrr,
    targetScore: asFiniteNumber(rec['targetScore']),
    runsNeeded: asFiniteNumber(rec['runsNeeded']),
    ballsRemaining,
    bowler: asString(rec['bowler']) ?? '',
    winner: asString(rec['winner']),
  };
}

function parseBatter(value: unknown): BatterRecord | null {
  const rec = asRecord(value);
  if (!rec) return null;
  const name = asString(rec['name']);
  const runs = asFiniteNumber(rec['runs']);
  const balls = asFiniteNumber(rec['balls']);
  if (!name || runs === null || balls === null) return null;
  return {
    innings: asFiniteNumber(rec['innings']) ?? 1,
    name,
    team: asString(rec['team']) ?? '',
    runs,
    balls,
    fours: asFiniteNumber(rec['fours']) ?? 0,
    sixes: asFiniteNumber(rec['sixes']) ?? 0,
    strikeRate: asFiniteNumber(rec['strikeRate']) ?? 0,
    isOut: Boolean(rec['isOut']),
    dismissal: asString(rec['dismissal']),
  };
}

function parseBowler(value: unknown): BowlerRecord | null {
  const rec = asRecord(value);
  if (!rec) return null;
  const name = asString(rec['name']);
  const overs = asString(rec['overs']);
  const runsConceded = asFiniteNumber(rec['runsConceded']);
  const wickets = asFiniteNumber(rec['wickets']);
  if (!name || !overs || runsConceded === null || wickets === null) return null;
  return {
    innings: asFiniteNumber(rec['innings']) ?? 1,
    name,
    team: asString(rec['team']) ?? '',
    overs,
    runsConceded,
    wickets,
    economy: asFiniteNumber(rec['economy']) ?? 0,
  };
}

function parseArray<T>(value: unknown, parser: (item: unknown) => T | null): T[] {
  if (!Array.isArray(value)) return [];
  const out: T[] = [];
  for (const item of value) {
    const parsed = parser(item);
    if (parsed) out.push(parsed);
  }
  return out;
}

function plural(count: number, singular: string, pluralWord = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralWord}`;
}

function formatBatterLine(batter: BatterRecord, includeInnings: boolean): string {
  const teamPart = batter.team ? ` (${batter.team})` : '';
  const innPart = includeInnings ? ` in Innings ${batter.innings}` : '';
  const statusPart = batter.isOut
    ? batter.dismissal
      ? `, out (${batter.dismissal})`
      : ', out'
    : ', not out';
  return `${batter.name}${teamPart} is the top scorer${innPart} with ${plural(batter.runs, 'run')} off ${plural(batter.balls, 'ball')} (${batter.fours} fours, ${batter.sixes} sixes, SR ${batter.strikeRate.toFixed(1)}${statusPart}).`;
}

function formatBowlerFigures(bowler: BowlerRecord, includeInnings: boolean): string {
  const teamPart = bowler.team ? ` (${bowler.team})` : '';
  const innPart = includeInnings ? ` [Inn ${bowler.innings}]` : '';
  return `${bowler.name}${teamPart}${innPart}: ${bowler.wickets}/${bowler.runsConceded} in ${bowler.overs} overs (economy ${bowler.economy.toFixed(2)})`;
}

function detectRequestedInnings(q: string): number | null {
  if (/\b(?:innings\s*1|first\s+innings|1st\s+innings)\b/i.test(q)) return 1;
  if (/\b(?:innings\s*2|second\s+innings|2nd\s+innings)\b/i.test(q)) return 2;
  return null;
}

function findMentionedBowler(
  q: string,
  bowlers: BowlerRecord[],
  preferredInnings: number,
): BowlerRecord | null {
  const normalizedQ = q.toLowerCase();
  const candidates = bowlers.filter((b) => {
    const full = b.name.toLowerCase();
    if (full.length >= 3 && normalizedQ.includes(full)) return true;
    const parts = full.split(/[\s.]+/).filter((p) => p.length >= 3);
    const lastName = parts[parts.length - 1];
    return Boolean(lastName && new RegExp(`\\b${lastName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(q));
  });
  if (candidates.length === 0) return null;
  return (
    candidates.find((b) => b.innings === preferredInnings) ??
    [...candidates].sort((a, b) => b.innings - a.innings)[0] ??
    null
  );
}

/**
 * Answers supported cricket questions deterministically using ONLY the verified
 * match snapshot JSON already fetched from PostgreSQL. Never invents statistics.
 */
export function answerMatchQuestionFromData(
  question: string,
  matchContext: Record<string, unknown>,
): string {
  const trimmed = question.trim();
  if (!trimmed) {
    return UNAVAILABLE_MESSAGE;
  }

  // Reject clearly external/unsupported questions upfront so keyword overlaps never invent answers
  if (UNSUPPORTED_TOPIC_PATTERN.test(trimmed)) {
    return UNAVAILABLE_MESSAGE;
  }

  const q = trimmed.toLowerCase();
  const matchTitle = asString(matchContext['matchTitle']) ?? 'This match';
  const venue = asString(matchContext['venue']);
  const status = asString(matchContext['status']);
  const winner = asString(matchContext['winner']);
  const scoreboard = parseScoreboard(matchContext['scoreboard']);
  const effectiveStatus = status ?? scoreboard?.status ?? 'unknown';
  const allBatters = parseArray(matchContext['allBatters'], parseBatter);
  const allBowlers = parseArray(matchContext['allBowlers'], parseBowler);
  const topScorer = parseBatter(matchContext['topScorer']);
  const highestSr = parseBatter(matchContext['highestStrikeRateBatterMin3Balls']);
  const requestedInnings = detectRequestedInnings(q);
  const currentInnings = scoreboard?.currentInnings ?? 1;
  const hasMultipleInnings =
    new Set([...allBatters.map((b) => b.innings), ...allBowlers.map((b) => b.innings)]).size > 1 ||
    currentInnings > 1;

  // 1. Highest strike rate
  if (/\b(?:strike\s*rate|sr)\b/i.test(q)) {
    if (!highestSr) {
      return 'Strike rate leadership is unavailable in the stored match data right now (no batter has faced at least 3 balls yet).';
    }
    const teamPart = highestSr.team ? ` (${highestSr.team})` : '';
    const innPart = hasMultipleInnings ? ` in Innings ${highestSr.innings}` : '';
    return `${highestSr.name}${teamPart} has the highest strike rate (minimum 3 balls)${innPart} at ${highestSr.strikeRate.toFixed(1)} (${plural(highestSr.runs, 'run')} off ${plural(highestSr.balls, 'ball')}).`;
  }

  // 2. Specific bowler figures or current/leading bowling questions
  const mentionedBowler = findMentionedBowler(
    trimmed,
    allBowlers,
    requestedInnings ?? currentInnings,
  );
  if (
    mentionedBowler &&
    /\b(?:bowl|figure|stat|wicket|economy|over|concede|spell|doing|performance)\b/i.test(q)
  ) {
    return `${formatBowlerFigures(mentionedBowler, hasMultipleInnings)}.`;
  }

  if (/\b(?:who\s+is\s+bowling|current\s+bowler|bowling\s+right\s+now|active\s+bowler)\b/i.test(q)) {
    if (!scoreboard || effectiveStatus === 'upcoming' || !scoreboard.bowler || scoreboard.bowler === '-') {
      return 'Current bowler information is unavailable because the match has no active bowling data yet.';
    }
    const activeStats = allBowlers.find(
      (b) => b.innings === scoreboard.currentInnings && b.name.toLowerCase() === scoreboard.bowler.toLowerCase(),
    );
    if (activeStats) {
      return `${scoreboard.bowler} is currently bowling for ${scoreboard.bowlingTeamName}: ${activeStats.wickets}/${activeStats.runsConceded} in ${activeStats.overs} overs (economy ${activeStats.economy.toFixed(2)}).`;
    }
    return `${scoreboard.bowler} is currently bowling for ${scoreboard.bowlingTeamName}.`;
  }

  if (
    /\b(?:bowling\s+figure|bowling\s+stat|bowler\s+figure|bowler\s+stat|best\s+bowler|leading\s+bowler|top\s+bowler|most\s+wicket|wicket[\s-]+taker|economy|bowling)\b/i.test(
      q,
    )
  ) {
    const pool = requestedInnings
      ? allBowlers.filter((b) => b.innings === requestedInnings)
      : allBowlers;
    const activePool = pool.filter(
      (b) => b.overs !== '0.0' || b.runsConceded > 0 || b.wickets > 0,
    );
    if (activePool.length === 0) {
      return 'Bowling figures are not available in the stored match data yet.';
    }
    const sorted = [...activePool].sort(
      (a, b) => b.wickets - a.wickets || a.economy - b.economy || a.runsConceded - b.runsConceded,
    );
    const lines = sorted.slice(0, 3).map((b) => formatBowlerFigures(b, !requestedInnings && hasMultipleInnings));
    return `Stored bowling figures: ${lines.join('; ')}.`;
  }

  // 3. Top scorer / leading batter
  if (
    /\b(?:top\s+scorer|top\s+batter|top\s+batsman|highest\s+scorer|highest\s+run|most\s+runs|leading\s+scorer|leading\s+run|leading\s+batter|best\s+batter|best\s+batsman|scored\s+the\s+most)\b/i.test(
      q,
    )
  ) {
    const filteredBatters = requestedInnings
      ? allBatters.filter((b) => b.innings === requestedInnings)
      : allBatters;
    const chosen = requestedInnings
      ? [...filteredBatters].sort((a, b) => b.runs - a.runs || b.strikeRate - a.strikeRate)[0] ?? null
      : topScorer ??
        ([...filteredBatters].sort((a, b) => b.runs - a.runs || b.strikeRate - a.strikeRate)[0] ?? null);

    if (!chosen || (chosen.runs === 0 && chosen.balls === 0)) {
      return 'Top scorer data is unavailable because no batter has recorded runs or balls faced yet.';
    }
    return formatBatterLine(chosen, !requestedInnings && hasMultipleInnings);
  }

  // 4. Current innings & match status / winner
  if (
    /\b(?:which\s+innings|current\s+innings|innings\s+status|match\s+status|status|who\s+won|winner|result|is\s+the\s+match\s+live|live\s+right\s+now|match\s+over|completed)\b/i.test(
      q,
    )
  ) {
    if (effectiveStatus === 'completed') {
      const winnerText = winner ?? scoreboard?.winner;
      const scoreNote = scoreboard
        ? ` Final recorded score: ${scoreboard.battingTeamName} ${scoreboard.runs}/${scoreboard.wickets} (${scoreboard.overs}/${scoreboard.oversPerInnings}.0 overs).`
        : '';
      return winnerText
        ? `Match status: completed. ${winnerText}.${scoreNote}`
        : `Match status: completed. No winner summary is stored.${scoreNote}`;
    }
    if (effectiveStatus === 'upcoming') {
      const venueNote = venue ? ` at ${venue}` : '';
      return `Match status: upcoming. ${matchTitle}${venueNote} has not started yet.`;
    }
    if (effectiveStatus === 'live' && scoreboard) {
      const chaseNote =
        scoreboard.currentInnings === 2 && scoreboard.targetScore !== null
          ? ` Target: ${scoreboard.targetScore}.`
          : '';
      return `Match status: live — ${matchTitle} is in Innings ${scoreboard.currentInnings} of 2. ${scoreboard.battingTeamName} are ${scoreboard.runs}/${scoreboard.wickets} in ${scoreboard.overs}/${scoreboard.oversPerInnings}.0 overs.${chaseNote}`;
    }
    return `Match status is ${effectiveStatus}. Detailed live innings data is currently unavailable.`;
  }

  // 5. Wickets
  if (/\b(?:wicket|wickets|how\s+many\s+out|all\s+out)\b/i.test(q)) {
    if (!scoreboard || effectiveStatus === 'upcoming') {
      return 'Wicket data is unavailable because the match has not started yet.';
    }
    const remaining = Math.max(0, 10 - scoreboard.wickets);
    return `${scoreboard.battingTeamName} have lost ${plural(scoreboard.wickets, 'wicket')} in Innings ${scoreboard.currentInnings} (${scoreboard.runs}/${scoreboard.wickets} in ${scoreboard.overs} overs), with ${plural(remaining, 'wicket')} remaining.`;
  }

  // 6. Run rate
  if (/\b(?:run\s+rate|crr|rrr|required\s+rate|current\s+rate|scoring\s+rate)\b/i.test(q)) {
    if (!scoreboard || effectiveStatus === 'upcoming') {
      return 'Run rate data is unavailable because the match has not started yet.';
    }
    const base =
      scoreboard.legalBalls === 0
        ? `The current run rate is 0.00 in Innings ${scoreboard.currentInnings} (no legal deliveries bowled yet).`
        : `The current run rate is ${scoreboard.crr.toFixed(2)} (${scoreboard.battingTeamName} ${scoreboard.runs}/${scoreboard.wickets} in ${scoreboard.overs} overs).`;
    if (scoreboard.currentInnings === 2 && scoreboard.targetScore !== null) {
      const needed = scoreboard.runsNeeded ?? Math.max(0, scoreboard.targetScore - scoreboard.runs);
      return `${base} Required run rate is ${scoreboard.rrr.toFixed(2)} (need ${plural(needed, 'run')} from ${plural(scoreboard.ballsRemaining, 'ball')} for target ${scoreboard.targetScore}).`;
    }
    if (/\b(?:rrr|required\s+rate)\b/i.test(q)) {
      return `${base} Required run rate is unavailable because no chase target has been set yet.`;
    }
    return base;
  }

  // 7. Overs / balls remaining
  if (/\b(?:over|overs|balls\s+left|balls\s+remaining|how\s+many\s+balls)\b/i.test(q)) {
    if (!scoreboard || effectiveStatus === 'upcoming') {
      return 'Overs data is unavailable because the match has not started yet.';
    }
    const maxBalls = scoreboard.oversPerInnings * 6;
    if (scoreboard.legalBalls >= maxBalls || scoreboard.wickets >= 10) {
      return `Innings ${scoreboard.currentInnings} is finished at ${scoreboard.overs}/${scoreboard.oversPerInnings}.0 overs (${scoreboard.runs}/${scoreboard.wickets}).`;
    }
    return `Innings ${scoreboard.currentInnings} is at ${scoreboard.overs}/${scoreboard.oversPerInnings}.0 overs (${scoreboard.runs}/${scoreboard.wickets}), with ${plural(scoreboard.ballsRemaining, 'ball')} remaining.`;
  }

  // 8. Current score / target / runs needed
  if (/\b(?:score|total|target|runs\s+needed|chasing|how\s+many\s+runs|batting)\b/i.test(q)) {
    if (!scoreboard || effectiveStatus === 'upcoming') {
      return 'No score is available yet because the match has not started.';
    }
    if (/\btarget\b/i.test(q) && scoreboard.targetScore === null) {
      return `No target has been set yet — Innings ${scoreboard.currentInnings} is currently at ${scoreboard.runs}/${scoreboard.wickets} (${scoreboard.overs}/${scoreboard.oversPerInnings}.0 overs).`;
    }
    const base = `${scoreboard.battingTeamName} are ${scoreboard.runs}/${scoreboard.wickets} in ${scoreboard.overs}/${scoreboard.oversPerInnings}.0 overs (Innings ${scoreboard.currentInnings}, CRR ${scoreboard.crr.toFixed(2)}).`;
    if (scoreboard.currentInnings === 2 && scoreboard.targetScore !== null) {
      const needed = scoreboard.runsNeeded ?? Math.max(0, scoreboard.targetScore - scoreboard.runs);
      return `${base} Target: ${scoreboard.targetScore} (need ${plural(needed, 'run')} from ${plural(scoreboard.ballsRemaining, 'ball')}).`;
    }
    return base;
  }

  return UNAVAILABLE_MESSAGE;
}
