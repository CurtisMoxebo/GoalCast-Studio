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
  kickoffTime: string; // ISO 8601 string
  espnEventId?: string;
  espnLeagueCode?: string;
  homeTeamId?: string;
  awayTeamId?: string;
}

export interface PredictionSuggestion {
  category: 'RESULT' | 'GOALS' | 'CORNERS';
  code: string;
  label: string;
  spokenText: string;
  confidence?: number;
  reasoning?: string;
}

export interface GamePredictionResult {
  gameId: string;
  homeTeam: string;
  awayTeam: string;
  predictions: PredictionSuggestion[];
}

export interface ValidatableGame {
  homeTeam: string;
  awayTeam: string;
  kickoffTime: string;
  selections: {
    code: string;
    label: string;
    category: string;
  }[];
}

export interface ValidationResult {
  isHit: boolean;
  notes: string;
}

export interface GameOutcomeEvaluationInput {
  gameId: string;
  homeTeam: string;
  awayTeam: string;
  competition?: string;
  kickoffTime: string;
  selections: {
    code: string;
    label: string;
    category?: string;
  }[];
}

export interface GameOutcomeEvaluationResult {
  gameId: string;
  realOutcome: 'PENDING' | 'HIT' | 'MISS';
  realScore?: string;
  realOutcomeDetails?: string;
}

export interface PredictionReasonInput {
  homeTeam: string;
  awayTeam: string;
  competition?: string;
  kickoffTime?: string;
  selections: {
    code: string;
    label: string;
    spokenText?: string;
  }[];
}

export interface MatchScoreLookupInput {
  gameId: string;
  homeTeam: string;
  awayTeam: string;
  competition?: string;
  kickoffTime?: string;
}

export interface MatchScoreLookupResult {
  gameId: string;
  homeScore: number | null;
  awayScore: number | null;
}

export interface CorrectScorePredictionResult {
  gameId: string;
  homeTeam: string;
  awayTeam: string;
  homeScore: number;
  awayScore: number;
  confidence?: number;
  reason?: string;
}

export interface IAIService {
  readonly providerName: string;
  fetchUpcomingGames(targetDate: string, timezone: string): Promise<UpcomingGame[]>;
  generatePredictions(games: UpcomingGame[]): Promise<GamePredictionResult[]>;
  generateCorrectScorePredictions?(games: UpcomingGame[]): Promise<CorrectScorePredictionResult[]>;
  generatePredictionReason?(input: PredictionReasonInput): Promise<string>;
  fetchMatchScores?(games: MatchScoreLookupInput[]): Promise<MatchScoreLookupResult[]>;
  validatePreviousPredictions(games: ValidatableGame[]): Promise<ValidationResult>;
  resolveGameOutcomes?(games: GameOutcomeEvaluationInput[]): Promise<GameOutcomeEvaluationResult[]>;
}
