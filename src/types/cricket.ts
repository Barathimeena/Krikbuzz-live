export type PredictionBucket = '0-5' | '6-10' | '11+';

export interface UserDTO {
  id: number;
  uid: string;
  name: string;
  email: string;
  role: 'fan' | 'admin';
  favouriteTeams: string[];
  createdAt: string;
}

export interface InningsSummaryDTO {
  inningsNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  overs: string;
  crr: number;
  isComplete: boolean;
}

export interface MatchListItem {
  id: string;
  title: string;
  series: string;
  venue: string;
  format: string;
  oversPerInnings: number;
  status: 'live' | 'upcoming' | 'completed';
  scheduledAt: string;
  teamAName: string;
  teamAShort: string;
  teamALogo: string;
  teamAColor: string;
  teamBName: string;
  teamBShort: string;
  teamBLogo: string;
  teamBColor: string;
  currentInnings: number;
  targetScore: number | null;
  winner: string | null;
  tossSummary: string | null;
  lastSeq: number;
  updatedAt: string;
  inningsSummary: InningsSummaryDTO[];
  scoreSummary: string | null;
  winProbTeamA: number;
  winProbTeamB: number;
  projectedScore: number | null;
}

export interface ScoreboardDTO {
  matchId: string;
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
  striker: string;
  nonStriker: string;
  bowler: string;
  partnershipRuns: number;
  partnershipBalls: number;
  extras: {
    wides: number;
    noBalls: number;
    byes: number;
    legByes: number;
    total: number;
  };
  recentBalls: {
    seq: number;
    outcome: string;
    totalRuns: number;
    isLegal: boolean;
    isWicket: boolean;
    overLabel: string;
  }[];
  winner: string | null;
  lastSeq: number;
}

export interface DeliveryDTO {
  id: number;
  matchId: string;
  seq: number;
  innings: number;
  over: number;
  ballInOver: number;
  overLabel: string;
  outcome: string;
  runsBat: number;
  runsExtra: number;
  totalRuns: number;
  extraType: string | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketKind: string | null;
  batter: string;
  nonStriker: string;
  bowler: string;
  scoreAfter: number;
  wicketsAfter: number;
  legalBallsAfter: number;
  commentaryEn: string;
  commentaryTa: string;
  aiCommentaryStatus: string;
  createdAt: string;
}

export interface BatterStatDTO {
  id: number;
  inningsNumber: number;
  playerName: string;
  team: string;
  runsScored: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
  isOut: boolean;
  dismissalText: string | null;
  battingOrder: number;
  strikeRate: number;
}

export interface BowlerStatDTO {
  id: number;
  inningsNumber: number;
  playerName: string;
  team: string;
  ballsBowled: number;
  overs: string;
  runsConceded: number;
  wicketsTaken: number;
  wides: number;
  noBalls: number;
  economy: number;
}

export interface HighlightItem {
  seq: number;
  label: string;
  description: string;
  over: string;
  type: 'wicket' | 'six' | 'four' | 'milestone';
}

export interface InsightsDTO {
  matchId?: string;
  winProbTeamA: number;
  winProbTeamB: number;
  projectedScore: number;
  factors: string[];
  highlights: HighlightItem[];
}

export interface PredictionDTO {
  id: number;
  matchId: string;
  userId: number;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  actualRuns: number | null;
  pointsAwarded: number | null;
  isCorrect: boolean | null;
  scoredAt: string | null;
  createdAt: string;
}

export interface LeaderboardEntryDTO {
  rank: number;
  userId: number;
  name: string;
  totalPoints: number;
  correctPredictions: number;
  totalPredictions: number;
  history: PredictionDTO[];
}

export interface ChatMessageDTO {
  id: number;
  matchId: string;
  userId: number;
  userName: string;
  userRole: string;
  text: string;
  moderationStatus: string;
  createdAt: string;
}

export interface InningsDetailDTO extends InningsSummaryDTO {
  extrasWides: number;
  extrasNoBalls: number;
  extrasByes: number;
  extrasLegByes: number;
  striker: string;
  nonStriker: string;
  bowler: string;
  partnershipRuns: number;
  partnershipBalls: number;
  summaryHighlights: string[];
}

export interface OverProgressionPoint {
  over: number;
  innings1?: number;
  innings2?: number;
  runs1: number;
  runs2: number;
  w1: number;
  w2: number;
}

export interface MatchSnapshotDTO {
  match: {
    id: string;
    title: string;
    series: string;
    venue: string;
    format: string;
    oversPerInnings: number;
    status: 'live' | 'upcoming' | 'completed';
    scheduledAt: string;
    teamAName: string;
    teamAShort: string;
    teamALogo: string;
    teamAColor: string;
    teamBName: string;
    teamBShort: string;
    teamBLogo: string;
    teamBColor: string;
    currentInnings: number;
    targetScore: number | null;
    winner: string | null;
    tossSummary: string | null;
    lastSeq: number;
    updatedAt: string;
  };
  scoreboard: ScoreboardDTO;
  innings: InningsDetailDTO[];
  playerStats: {
    batters: BatterStatDTO[];
    bowlers: BowlerStatDTO[];
  };
  allPlayerStats: {
    batters: BatterStatDTO[];
    bowlers: BowlerStatDTO[];
  };
  insights: InsightsDTO;
  deliveries: DeliveryDTO[];
  chatMessages: ChatMessageDTO[];
  leaderboard: LeaderboardEntryDTO[];
  userPredictions: PredictionDTO[];
  overProgression: OverProgressionPoint[];
}

export const TEAM_DIRECTORY = [
  {
    short: 'CS',
    name: 'Chennai Strikers',
    logo: '/src/assets/images/crest_chennai_strikers_1797918279336.jpg',
    city: 'Chennai',
  },
  {
    short: 'MT',
    name: 'Mumbai Titans',
    logo: '/src/assets/images/crest_mumbai_titans_1797918278746.jpg',
    city: 'Mumbai',
  },
  {
    short: 'BR',
    name: 'Bengaluru Royals',
    logo: '/src/assets/images/crest_bengaluru_royals_1797918278962.jpg',
    city: 'Bengaluru',
  },
  {
    short: 'KH',
    name: 'Kolkata Hawks',
    logo: '/src/assets/images/crest_kolkata_hawks_1797918279493.jpg',
    city: 'Kolkata',
  },
] as const;

export const HERO_STADIUM_URL = '/src/assets/images/hero_stadium_night_1797918280173.jpg';
