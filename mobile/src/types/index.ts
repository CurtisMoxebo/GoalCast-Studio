export interface UpcomingGame {
  id: string;
  homeTeam: string;
  homeTeamLogo?: string;
  homeTeamColor?: string;
  awayTeam: string;
  awayTeamLogo?: string;
  awayTeamColor?: string;
  competition: string;
  competitionLogo?: string;
  kickoffTime: string;
  espnEventId?: string;
  espnLeagueCode?: string;
  homeTeamId?: string;
  awayTeamId?: string;
}

export interface RecentMatchStat {
  eventId: string;
  date: string;
  competition: string;
  isHome: boolean;
  opponent: string;
  opponentLogo?: string;
  teamGoals: number;
  opponentGoals: number;
  result: 'W' | 'D' | 'L';
  possessionPct?: number;
  totalShots?: number;
  shotsOnTarget?: number;
  corners?: number;
  closingMoneylineDecimal?: number;
  estXgFor?: number;
  estXgAgainst?: number;
  preMatchWinShare?: number;
  redCards?: number;
  opponentRedCards?: number;
  isPriorSeason?: boolean;
}

export interface TeamAggregateStats {
  teamName: string;
  gamesAnalyzed: number;
  wins: number;
  draws: number;
  losses: number;
  form: ('W' | 'D' | 'L')[];
  avgGoalsFor: number;
  avgGoalsAgainst: number;
  avgPossessionPct: number | null;
  avgShots: number | null;
  avgShotsOnTarget: number | null;
  avgCorners: number | null;
  cleanSheets: number;
  bttsRate: number;
  over25Rate: number;
  avgXgFor?: number | null;
  avgXgAgainst?: number | null;
  seasonRank?: number | null;
  seasonPoints?: number | null;
  seasonGamesPlayed?: number | null;
}

export interface MarketProbabilityItem {
  code: string;
  label: string;
  category: 'RESULT' | 'GOALS';
  spokenText: string;
  probability: number; // 0..1
  decimalOdds: number | null;
  oddsSource: 'live' | 'calibrated' | 'none';
  impliedProbability: number | null;
  expectedValue: number | null; // (probability * decimalOdds) - 1
  valueScore: number; // Risk-adjusted Single-Bet Sharpe (> 0 for +EV, <= 0 for -EV)
  fairOdds?: number | null;
  kellyPct?: number | null; // Quarter-Kelly bankroll fraction (0..0.25)
  lineMovement?: number | null; // Fair prob shift open -> current (>0 = sharp steam)
}

export interface HeadToHeadSummary {
  matches: number;
  homeWins: number;
  draws: number;
  awayWins: number;
  avgTotalGoals: number;
  lastDate: string;
}

export interface SampleWindowMeta {
  homeMatches: number;
  awayMatches: number;
  homeEffectiveWeight: number;
  awayEffectiveWeight: number;
  homeVolatility: number;
  awayVolatility: number;
}

export interface MatchAnalyticsResponse {
  gameId: string;
  homeTeam: string;
  awayTeam: string;
  competition: string;
  expectedGoals: {
    home: number;
    away: number;
    total: number;
  };
  oddsProvider: string | null;
  markets: MarketProbabilityItem[];
  bestValuePick: MarketProbabilityItem | null;
  bestValueReason: string;
  homeRecentGames: RecentMatchStat[];
  awayRecentGames: RecentMatchStat[];
  homeStats: TeamAggregateStats;
  awayStats: TeamAggregateStats;
  leagueAvgGoals?: number;
  isNeutralSite?: boolean;
  h2hSummary?: HeadToHeadSummary | null;
  sampleWindow?: SampleWindowMeta;
  restDays?: {
    home: number | null;
    away: number | null;
  };
}

export interface PredictionSelection {
  code: string;
  label: string;
  category: 'RESULT' | 'GOALS' | 'CORNERS';
  spokenText?: string;
}

export interface BettingOption {
  id: string;
  category: 'RESULT' | 'GOALS' | 'CORNERS';
  code: string;
  label: string;
  spokenTemplate: string;
}

export interface BettingCategory {
  id: 'RESULT' | 'GOALS' | 'CORNERS';
  title: string;
  description: string;
}

export interface VideoSettings {
  backgroundVideo: string;
  backgroundAudio: string;
  voiceActor: string;
  customIntroSpeech?: string;
  thumbnailTimestamp: number; // e.g. 5.0
  description: string;
  scheduledPostTime?: string; // ISO 8601 string, must be >= now + 30 mins
}

export interface SelectedGamePrediction {
  game: UpcomingGame;
  selections: PredictionSelection[];
}

export interface MediaAsset {
  id: string;
  name: string;
  filename: string;
  sizeBytes?: number;
}

export interface VoiceOption {
  id: string;
  name: string;
  gender: 'female' | 'male';
  accent?: string;
  description?: string;
}

export interface HistoryItem {
  id: string;
  status: 'ACCEPTED' | 'PREVIEW' | 'CANCELLED' | 'DELETED';
  groupOutcome?: 'PENDING' | 'HIT' | 'MISS';
  targetDate: string;
  description: string;
  thumbnailTimestamp?: number;
  createdAt: string;
  localVideoPath?: string;
  games: {
    id?: string;
    homeTeam: string;
    homeTeamLogo?: string;
    awayTeam: string;
    awayTeamLogo?: string;
    competition?: string;
    kickoffTime?: string;
    reason?: string | null;
    homeScore?: number | null;
    awayScore?: number | null;
    selections: {
      code: string;
      label: string;
      category?: string;
    }[];
  }[];
}
