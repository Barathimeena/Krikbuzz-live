export type PredictionBucket = '0-5' | '6-10' | '11+';

export interface DeliverySpec {
  outcome: '0' | '1' | '2' | '3' | '4' | '6' | 'W' | 'WD' | 'NB' | 'B' | 'LB';
  runsBat: number;
  runsExtra: number;
  totalRuns: number;
  extraType: 'wide' | 'no_ball' | 'bye' | 'leg_bye' | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketKind: string | null;
}

export const BUCKETS: PredictionBucket[] = ['0-5', '6-10', '11+'];

export function formatOvers(legalBalls: number): string {
  const safeBalls = Math.max(0, Math.floor(legalBalls));
  const completedOvers = Math.floor(safeBalls / 6);
  const rem = safeBalls % 6;
  return `${completedOvers}.${rem}`;
}

export function calculateCurrentRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

export function calculateRequiredRunRate(
  targetScore: number | null | undefined,
  currentRuns: number,
  legalBalls: number,
  maxOvers = 20,
): number {
  if (!targetScore || targetScore <= 0) return 0;
  const runsNeeded = targetScore - currentRuns;
  if (runsNeeded <= 0) return 0;
  const remainingBalls = maxOvers * 6 - legalBalls;
  if (remainingBalls <= 0) return Number((runsNeeded * 6).toFixed(2));
  return Number(((runsNeeded * 6) / remainingBalls).toFixed(2));
}

export function calculateStrikeRate(runs: number, ballsFaced: number): number {
  if (ballsFaced <= 0) return 0;
  return Number(((runs / ballsFaced) * 100).toFixed(1));
}

export function calculateEconomy(runsConceded: number, ballsBowled: number): number {
  if (ballsBowled <= 0) return 0;
  return Number(((runsConceded * 6) / ballsBowled).toFixed(2));
}

export function getBucketForRuns(overRuns: number): PredictionBucket {
  if (overRuns <= 5) return '0-5';
  if (overRuns <= 10) return '6-10';
  return '11+';
}

export function scorePrediction(predicted: PredictionBucket, actualRuns: number): {
  points: number;
  isCorrect: boolean;
  actualBucket: PredictionBucket;
} {
  const actualBucket = getBucketForRuns(actualRuns);
  const predIndex = BUCKETS.indexOf(predicted);
  const actualIndex = BUCKETS.indexOf(actualBucket);

  if (predIndex === -1 || actualIndex === -1) {
    return { points: 0, isCorrect: false, actualBucket };
  }
  if (predIndex === actualIndex) {
    return { points: 10, isCorrect: true, actualBucket };
  }
  if (Math.abs(predIndex - actualIndex) === 1) {
    return { points: 3, isCorrect: false, actualBucket };
  }
  return { points: 0, isCorrect: false, actualBucket };
}

export function isPredictionOpenForOver(
  matchStatus: string,
  currentInnings: number,
  targetInnings: number,
  currentLegalBalls: number,
  targetOver: number,
  oversPerInnings = 20,
  hasTargetOverStarted = false,
): { open: boolean; reason?: string } {
  if (matchStatus !== 'live') {
    return { open: false, reason: 'Match is not currently live.' };
  }
  if (targetInnings !== currentInnings) {
    return { open: false, reason: 'Predictions are only open for the active innings.' };
  }
  if (targetOver < 1 || targetOver > oversPerInnings) {
    return { open: false, reason: `Over must be between 1 and ${oversPerInnings}.` };
  }
  if (hasTargetOverStarted) {
    return {
      open: false,
      reason: `Over ${targetOver} has already started and predictions are locked.`,
    };
  }
  const overStartLegalBall = (targetOver - 1) * 6;
  const overAlreadyStarted =
    targetOver === 1
      ? currentLegalBalls > 0
      : currentLegalBalls >= overStartLegalBall;
  if (overAlreadyStarted) {
    return {
      open: false,
      reason: `Over ${targetOver} has already started and predictions are locked.`,
    };
  }
  return { open: true };
}

export function shouldRotateStrike(delivery: DeliverySpec): boolean {
  if (delivery.extraType === 'wide') {
    return (delivery.runsExtra - 1) % 2 === 1;
  }
  if (delivery.extraType === 'bye' || delivery.extraType === 'leg_bye') {
    return delivery.runsExtra % 2 === 1;
  }
  return delivery.runsBat % 2 === 1;
}

export function buildFallbackCommentary(
  delivery: DeliverySpec,
  batter: string,
  bowler: string,
  overLabel: string,
): { en: string; ta: string } {
  switch (delivery.outcome) {
    case '0':
      return {
        en: `${overLabel} ${bowler} to ${batter}, dot ball — tight line, defended back cleanly.`,
        ta: `${overLabel} ${bowler} வீசிய பந்தில் ${batter} ரன் ஏதும் எடுக்கவில்லை.`,
      };
    case '1':
      return {
        en: `${overLabel} ${bowler} to ${batter}, pushed into the gap for a quick single.`,
        ta: `${overLabel} ${batter} இடைவெளியில் தட்டி ஒரு ரன் ஓடினார்.`,
      };
    case '2':
      return {
        en: `${overLabel} ${bowler} to ${batter}, placed well past mid-wicket for two runs.`,
        ta: `${overLabel} ${batter} நன்றாக அடித்து இரண்டு ரன்கள் சேர்த்தார்.`,
      };
    case '3':
      return {
        en: `${overLabel} ${bowler} to ${batter}, driven deep and they race back for three.`,
        ta: `${overLabel} பந்து ஆழமாகச் சென்றதால் மூன்று ரன்கள் கிடைத்தன.`,
      };
    case '4':
      return {
        en: `${overLabel} Four! ${batter} threads ${bowler} cleanly through the boundary ropes.`,
        ta: `${overLabel} பவுண்டரி! ${batter} அடித்த பந்து நான்கு ரன்களுக்குச் சென்றது.`,
      };
    case '6':
      return {
        en: `${overLabel} Six! ${batter} launches ${bowler} high over the stands!`,
        ta: `${overLabel} சிக்ஸர்! ${batter} பந்தை மைதானத்திற்கு வெளியே அனுப்பினார்!`,
      };
    case 'W':
      return {
        en: `${overLabel} Wicket! ${bowler} breaks through — ${batter} is out (${delivery.wicketKind ?? 'caught'}).`,
        ta: `${overLabel} விக்கெட்! ${bowler} பந்துவீச்சில் ${batter} ஆட்டமிழந்தார்.`,
      };
    case 'WD':
      return {
        en: `${overLabel} Wide from ${bowler}, drifting outside the tramline. +${delivery.totalRuns} extra.`,
        ta: `${overLabel} ${bowler} வீசிய வைட் பந்து, கூடுதலாக ${delivery.totalRuns} ரன்.`,
      };
    case 'NB':
      return {
        en: `${overLabel} No-ball! ${bowler} oversteps — ${delivery.totalRuns} added to the total.`,
        ta: `${overLabel} நோ-பால்! ${bowler} கோட்டைத் தாண்டினார், ${delivery.totalRuns} ரன்கள் சேர்க்கப்பட்டன.`,
      };
    case 'B':
      return {
        en: `${overLabel} Byes taken as the ball slips past the keeper for ${delivery.runsExtra}.`,
        ta: `${overLabel} பைஸ் முறையில் ${delivery.runsExtra} ரன்கள் கிடைத்தன.`,
      };
    case 'LB':
      return {
        en: `${overLabel} Leg-bye off the pads as ${batter} sprints through for ${delivery.runsExtra}.`,
        ta: `${overLabel} லெக்-பை முறையில் ${delivery.runsExtra} ரன்கள் எடுக்கப்பட்டன.`,
      };
  }
}

export function computeProjectedScoreAndWinProb(params: {
  inningsNumber: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  oversPerInnings: number;
  targetScore: number | null;
  battingTeam: string;
  bowlingTeam: string;
  teamAShort: string;
  status: string;
  winner: string | null;
}): {
  winProbTeamA: number;
  winProbTeamB: number;
  projectedScore: number;
  factors: string[];
} {
  const maxBalls = params.oversPerInnings * 6;
  const remainingBalls = Math.max(0, maxBalls - params.legalBalls);
  const wicketsLeft = Math.max(0, 10 - params.wickets);
  const crr = calculateCurrentRunRate(params.runs, params.legalBalls);

  if (params.status === 'completed' && params.winner) {
    const teamAWon = params.winner.includes(params.teamAShort);
    return {
      winProbTeamA: teamAWon ? 100 : 0,
      winProbTeamB: teamAWon ? 0 : 100,
      projectedScore: params.runs,
      factors: [`Match completed: ${params.winner}`],
    };
  }

  let projectedScore = 168;
  let battingProb = 50;
  const factors: string[] = [];

  if (params.inningsNumber === 1) {
    const oversPlayed = params.legalBalls / 6;
    const baseRate = oversPlayed >= 2 ? crr : 8.2;
    const resourceFactor = 0.65 + (wicketsLeft / 10) * 0.45;
    const futureRate = Math.min(12.5, Math.max(6.2, baseRate * resourceFactor));
    projectedScore = Math.round(params.runs + (remainingBalls / 6) * futureRate);

    const parScore = 168;
    const scoreDelta = projectedScore - parScore;
    battingProb = Math.round(Math.max(15, Math.min(85, 50 + scoreDelta * 0.8 + (wicketsLeft - 6) * 2.5)));

    factors.push(
      `Estimated pace: ${baseRate.toFixed(2)} RPO projects around ${projectedScore} in ${params.oversPerInnings} overs.`,
    );
    factors.push(
      `${wicketsLeft} wickets in hand provide ${wicketsLeft >= 7 ? 'strong' : wicketsLeft >= 4 ? 'moderate' : 'limited'} death-over acceleration.`,
    );
    if (params.legalBalls < 36) {
      factors.push('Powerplay fielding restrictions are shaping early scoring tempo.');
    } else if (remainingBalls <= 30) {
      factors.push('Death overs underway; each boundary or wicket shifts projections sharply.');
    }
  } else {
    const target = params.targetScore ?? 170;
    const runsNeeded = Math.max(0, target - params.runs);
    const rrr = calculateRequiredRunRate(target, params.runs, params.legalBalls, params.oversPerInnings);
    projectedScore =
      params.legalBalls >= 12
        ? Math.round(params.runs + (remainingBalls / 6) * Math.min(12.5, Math.max(5.5, crr * (0.7 + wicketsLeft * 0.03))))
        : target;

    const rateAdvantage = (params.legalBalls > 0 ? crr : 8.0) - rrr;
    const wicketEdge = (wicketsLeft - 5) * 6;
    const rawLogit = rateAdvantage * 0.65 + wicketEdge * 0.075 - (runsNeeded > remainingBalls * 2 ? 2.5 : 0);
    const sigmoid = 1 / (1 + Math.exp(-rawLogit));
    battingProb = Math.round(Math.max(3, Math.min(97, sigmoid * 100)));

    factors.push(
      `${params.battingTeam} need ${runsNeeded} runs from ${remainingBalls} balls (RRR ${rrr.toFixed(2)}).`,
    );
    factors.push(
      `${wicketsLeft} wickets remaining ${wicketsLeft >= 6 ? 'favour the chase' : 'keep bowling pressure high'}.`,
    );
    factors.push(
      `Current rate ${crr.toFixed(2)} is ${rateAdvantage >= 0 ? 'ahead of' : 'behind'} the required rate by ${Math.abs(rateAdvantage).toFixed(2)} RPO.`,
    );
  }

  const battingIsTeamA = params.battingTeam.includes(params.teamAShort) || params.battingTeam === params.teamAShort;
  const winProbTeamA = battingIsTeamA ? battingProb : 100 - battingProb;
  const winProbTeamB = 100 - winProbTeamA;

  return { winProbTeamA, winProbTeamB, projectedScore, factors };
}

export function generateRealisticDelivery(params: {
  legalBalls: number;
  oversPerInnings: number;
  wickets: number;
  inningsNumber: number;
  targetScore: number | null;
  runs: number;
}): DeliverySpec {
  const overNum = Math.floor(params.legalBalls / 6);
  const isPowerplay = overNum < 6;
  const isDeath = overNum >= params.oversPerInnings - 4;
  const r = Math.random();

  if (r < 0.04) {
    return {
      outcome: 'WD',
      runsBat: 0,
      runsExtra: 1,
      totalRuns: 1,
      extraType: 'wide',
      isLegal: false,
      isWicket: false,
      wicketKind: null,
    };
  }
  if (r < 0.06) {
    const bat = Math.random() < 0.35 ? 4 : Math.random() < 0.5 ? 1 : 0;
    return {
      outcome: 'NB',
      runsBat: bat,
      runsExtra: 1,
      totalRuns: bat + 1,
      extraType: 'no_ball',
      isLegal: false,
      isWicket: false,
      wicketKind: null,
    };
  }
  if (r < 0.075) {
    return {
      outcome: 'LB',
      runsBat: 0,
      runsExtra: 1,
      totalRuns: 1,
      extraType: 'leg_bye',
      isLegal: true,
      isWicket: false,
      wicketKind: null,
    };
  }
  if (r < 0.085) {
    return {
      outcome: 'B',
      runsBat: 0,
      runsExtra: 1,
      totalRuns: 1,
      extraType: 'bye',
      isLegal: true,
      isWicket: false,
      wicketKind: null,
    };
  }

  const wicketProb = isDeath ? 0.08 : isPowerplay ? 0.055 : 0.045;
  if (r < 0.085 + wicketProb && params.wickets < 10) {
    const kinds = ['caught at long-on', 'bowled', 'lbw', 'caught behind', 'caught at deep mid-wicket'];
    return {
      outcome: 'W',
      runsBat: 0,
      runsExtra: 0,
      totalRuns: 0,
      extraType: null,
      isLegal: true,
      isWicket: true,
      wicketKind: kinds[Math.floor(Math.random() * kinds.length)],
    };
  }

  const x = Math.random();
  const sixProb = isDeath ? 0.13 : isPowerplay ? 0.08 : 0.06;
  const fourProb = isDeath ? 0.18 : isPowerplay ? 0.16 : 0.12;
  const dotProb = isDeath ? 0.18 : 0.28;

  if (x < dotProb) {
    return { outcome: '0', runsBat: 0, runsExtra: 0, totalRuns: 0, extraType: null, isLegal: true, isWicket: false, wicketKind: null };
  }
  if (x < dotProb + 0.30) {
    return { outcome: '1', runsBat: 1, runsExtra: 0, totalRuns: 1, extraType: null, isLegal: true, isWicket: false, wicketKind: null };
  }
  if (x < dotProb + 0.42) {
    return { outcome: '2', runsBat: 2, runsExtra: 0, totalRuns: 2, extraType: null, isLegal: true, isWicket: false, wicketKind: null };
  }
  if (x < dotProb + 0.45) {
    return { outcome: '3', runsBat: 3, runsExtra: 0, totalRuns: 3, extraType: null, isLegal: true, isWicket: false, wicketKind: null };
  }
  if (x < dotProb + 0.45 + fourProb) {
    return { outcome: '4', runsBat: 4, runsExtra: 0, totalRuns: 4, extraType: null, isLegal: true, isWicket: false, wicketKind: null };
  }
  if (x < dotProb + 0.45 + fourProb + sixProb) {
    return { outcome: '6', runsBat: 6, runsExtra: 0, totalRuns: 6, extraType: null, isLegal: true, isWicket: false, wicketKind: null };
  }
  return { outcome: '1', runsBat: 1, runsExtra: 0, totalRuns: 1, extraType: null, isLegal: true, isWicket: false, wicketKind: null };
}
