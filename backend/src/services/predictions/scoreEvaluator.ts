export type EvaluatedStatus = 'PENDING' | 'HIT' | 'MISS';

export interface ScoreEvaluatableSelection {
  code: string;
  label?: string;
}

export interface ScoreEvaluatableGame {
  homeScore?: number | null;
  awayScore?: number | null;
  selections?: ScoreEvaluatableSelection[];
}

function parseThreshold(raw: string): number | null {
  const normalized = raw.replace(/_/g, '.');
  const val = parseFloat(normalized);
  return Number.isFinite(val) ? val : null;
}

/**
 * Evaluates a single betting selection against the final match score (homeScore - awayScore).
 * Returns 'HIT', 'MISS', or 'PENDING' (when the market cannot be determined solely from final score).
 */
export function evaluateSelectionFromScore(
  code: string,
  homeScore: number,
  awayScore: number,
  label?: string
): EvaluatedStatus {
  const norm = (code || '').toUpperCase().trim();
  const totalGoals = homeScore + awayScore;

  // 0. Exact / Correct Score (e.g. CS_2_1, CORRECT_SCORE_2_1, or "2-1")
  const csMatch = norm.match(/^(?:CS|CORRECT_SCORE)_(\d+)_(\d+)$/);
  if (csMatch) {
    return homeScore === Number(csMatch[1]) && awayScore === Number(csMatch[2]) ? 'HIT' : 'MISS';
  }

  // 1. Match Result (1X2)
  if (norm === '1') return homeScore > awayScore ? 'HIT' : 'MISS';
  if (norm === 'X') return homeScore === awayScore ? 'HIT' : 'MISS';
  if (norm === '2') return awayScore > homeScore ? 'HIT' : 'MISS';

  // 2. Double Chance
  if (norm === '1X') return homeScore >= awayScore ? 'HIT' : 'MISS';
  if (norm === 'X2') return awayScore >= homeScore ? 'HIT' : 'MISS';
  if (norm === '12') return homeScore !== awayScore ? 'HIT' : 'MISS';

  // 3. Draw No Bet (Tie No Bet) — draw is non-loss (push/safe), loss is MISS
  if (norm === '1 DNB' || norm === '1_DNB') return homeScore >= awayScore ? 'HIT' : 'MISS';
  if (norm === '2 DNB' || norm === '2_DNB') return awayScore >= homeScore ? 'HIT' : 'MISS';

  // 4. Both Teams to Score (BTTS)
  if (norm === 'BTTS_YES' || norm === 'BTTS') {
    return homeScore >= 1 && awayScore >= 1 ? 'HIT' : 'MISS';
  }
  if (norm === 'BTTS_NO') {
    return homeScore === 0 || awayScore === 0 ? 'HIT' : 'MISS';
  }

  // 5. Total Match Goals Over / Under (supports OVER_2.5_GOALS and OVER_2_5_GOALS)
  const totalOverMatch = norm.match(/^OVER_([0-9]+(?:[._][0-9]+)?)_GOALS$/);
  if (totalOverMatch) {
    const threshold = parseThreshold(totalOverMatch[1]);
    if (threshold !== null) return totalGoals > threshold ? 'HIT' : 'MISS';
  }
  const totalUnderMatch = norm.match(/^UNDER_([0-9]+(?:[._][0-9]+)?)_GOALS$/);
  if (totalUnderMatch) {
    const threshold = parseThreshold(totalUnderMatch[1]);
    if (threshold !== null) return totalGoals < threshold ? 'HIT' : 'MISS';
  }

  // 6. Home Team Goals Over / Under
  const homeOverMatch = norm.match(/^HOME_OVER_([0-9]+(?:[._][0-9]+)?)_GOALS$/);
  if (homeOverMatch) {
    const threshold = parseThreshold(homeOverMatch[1]);
    if (threshold !== null) return homeScore > threshold ? 'HIT' : 'MISS';
  }
  const homeUnderMatch = norm.match(/^HOME_UNDER_([0-9]+(?:[._][0-9]+)?)_GOALS$/);
  if (homeUnderMatch) {
    const threshold = parseThreshold(homeUnderMatch[1]);
    if (threshold !== null) return homeScore < threshold ? 'HIT' : 'MISS';
  }

  // 7. Away Team Goals Over / Under
  const awayOverMatch = norm.match(/^AWAY_OVER_([0-9]+(?:[._][0-9]+)?)_GOALS$/);
  if (awayOverMatch) {
    const threshold = parseThreshold(awayOverMatch[1]);
    if (threshold !== null) return awayScore > threshold ? 'HIT' : 'MISS';
  }
  const awayUnderMatch = norm.match(/^AWAY_UNDER_([0-9]+(?:[._][0-9]+)?)_GOALS$/);
  if (awayUnderMatch) {
    const threshold = parseThreshold(awayUnderMatch[1]);
    if (threshold !== null) return awayScore < threshold ? 'HIT' : 'MISS';
  }

  // 8. First / Last Goal Team (decidable when one or both teams scored 0)
  if (norm === 'FIRST_GOAL_HOME' || norm === 'LAST_GOAL_HOME') {
    if (homeScore === 0) return 'MISS';
    if (awayScore === 0 && homeScore >= 1) return 'HIT';
    return 'PENDING';
  }
  if (norm === 'FIRST_GOAL_AWAY' || norm === 'LAST_GOAL_AWAY') {
    if (awayScore === 0) return 'MISS';
    if (homeScore === 0 && awayScore >= 1) return 'HIT';
    return 'PENDING';
  }

  // 9. Fallback label parsing if code was non-standard
  const rawLabel = (label || '').toLowerCase();
  if (rawLabel.includes('both teams to score')) {
    const isNo = rawLabel.includes('no');
    const bothScored = homeScore >= 1 && awayScore >= 1;
    return (isNo ? !bothScored : bothScored) ? 'HIT' : 'MISS';
  }

  return 'PENDING';
}

/**
 * Dynamically determines a game's status ('PENDING' | 'HIT' | 'MISS') from its saved score.
 */
export function evaluateGameStatusFromScore(game: ScoreEvaluatableGame): EvaluatedStatus {
  if (
    game.homeScore === null ||
    game.homeScore === undefined ||
    game.awayScore === null ||
    game.awayScore === undefined ||
    !Number.isFinite(game.homeScore) ||
    !Number.isFinite(game.awayScore)
  ) {
    return 'PENDING';
  }

  const selections = game.selections || [];
  if (selections.length === 0) return 'PENDING';

  const results = selections.map((s) =>
    evaluateSelectionFromScore(s.code, game.homeScore as number, game.awayScore as number, s.label)
  );

  if (results.some((r) => r === 'MISS')) return 'MISS';
  if (results.every((r) => r === 'HIT')) return 'HIT';
  return 'PENDING';
}

/**
 * Dynamically determines the overall group status from its games' scores.
 * Strict rule: 1 MISS => group MISS; ALL HIT => group HIT; otherwise PENDING.
 */
export function evaluateGroupStatusFromScores(games: ScoreEvaluatableGame[]): EvaluatedStatus {
  if (!games || games.length === 0) return 'PENDING';
  const statuses = games.map((g) => evaluateGameStatusFromScore(g));
  if (statuses.some((s) => s === 'MISS')) return 'MISS';
  if (statuses.every((s) => s === 'HIT')) return 'HIT';
  return 'PENDING';
}
