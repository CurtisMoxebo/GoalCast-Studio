import { SUPPORTED_LEAGUES } from '../fixtures/realFixturesService';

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
  valueScore: number; // probability * decimalOdds (or probability when no odds)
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
}

export interface MatchAnalyticsInput {
  gameId: string;
  homeTeam: string;
  awayTeam: string;
  competition?: string;
  espnEventId?: string;
  espnLeagueCode?: string;
  homeTeamId?: string;
  awayTeamId?: string;
}

interface LiveOddsMap {
  provider: string | null;
  odds: Record<string, number>;
}

const CACHE_TTL_MS = 15 * 60 * 1000;
const analyticsCache = new Map<string, { expiresAt: number; data: MatchAnalyticsResponse }>();
const teamRecentCache = new Map<string, { expiresAt: number; data: RecentMatchStat[] }>();

async function fetchJsonWithTimeout(url: string, timeoutMs = 6500): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function americanToDecimal(american?: number | string | null): number | null {
  if (american === null || american === undefined || american === '') return null;
  const val = typeof american === 'string' ? parseFloat(american.replace(/[^\d.+-]/g, '')) : american;
  if (!Number.isFinite(val) || val === 0) return null;
  if (val > 0) return Number((1 + val / 100).toFixed(2));
  return Number((1 + 100 / Math.abs(val)).toFixed(2));
}

/**
 * ESPN propBets lists both Over and Under items for each Team Total Goals target under `current.over`.
 * Over odds strictly increase with target line (0.5 < 1.5 < 2.5 < 3.5), while Under odds strictly decrease.
 * Anchors on Over 0.5 (always the minimum at line 0.5) and uses its Poisson-implied goal rate
 * to disambiguate any out-of-order pair (e.g. Over 1.5 vs Under 1.5).
 */
export function resolveTeamTotalOverOdds(
  candidatesByTarget: Record<number, number[]>
): Record<number, number> {
  const result: Record<number, number> = {};
  const lines = [0.5, 1.5, 2.5, 3.5].filter((l) => (candidatesByTarget[l]?.length ?? 0) > 0);
  if (lines.length === 0) return result;

  // DraftKings feed lists all Over targets first, then all Under targets second.
  // If index-0 across lines is strictly increasing, it is already the Over curve.
  const firstCurve = lines.map((l) => candidatesByTarget[l][0]);
  const isStrictlyIncreasing = firstCurve.every((v, idx) => idx === 0 || v > firstCurve[idx - 1]);
  if (isStrictlyIncreasing) {
    lines.forEach((l, idx) => {
      result[l] = firstCurve[idx];
    });
    return result;
  }

  // Fallback for unsorted candidates: anchor Over 0.5 at minimum odd and use its implied Poisson lambda
  let estLambda = 1.35;
  if (candidatesByTarget[0.5]?.length) {
    const o05 = Math.min(...candidatesByTarget[0.5]);
    result[0.5] = o05;
    const p05 = Math.max(0.15, Math.min(0.95, 1 / (o05 * 1.05)));
    estLambda = -Math.log(1 - p05);
  }

  let prev = result[0.5] ?? 1.01;
  for (const line of [1.5, 2.5, 3.5]) {
    const list = candidatesByTarget[line];
    if (!list || list.length === 0) continue;
    const valid = list.filter((v) => v > prev);
    const pool = valid.length > 0 ? valid : list;

    // Poisson P(X > line) = P(X >= ceil(line))
    const kMin = Math.ceil(line);
    let pUnder = 0;
    for (let k = 0; k < kMin; k++) pUnder += poissonPmf(k, estLambda);
    const pOver = Math.max(0.03, Math.min(0.95, 1 - pUnder));
    const estOdd = 1 / (pOver * 1.05);

    const chosen = [...pool].sort((a, b) => Math.abs(a - estOdd) - Math.abs(b - estOdd))[0];
    result[line] = chosen;
    prev = chosen;
  }
  return result;
}

function resolveLeagueCode(competition?: string, espnLeagueCode?: string): string {
  if (espnLeagueCode) return espnLeagueCode;
  if (competition) {
    const lower = competition.toLowerCase();
    const matched = SUPPORTED_LEAGUES.find(
      (l) => lower.includes(l.name.toLowerCase()) || l.name.toLowerCase().includes(lower)
    );
    if (matched) return matched.code;
  }
  return 'eng.1';
}

function parseStatNumber(stats: any[], names: string[]): number | undefined {
  if (!Array.isArray(stats)) return undefined;
  for (const name of names) {
    const found = stats.find((s) => String(s?.name || '').toLowerCase() === name.toLowerCase());
    if (found?.displayValue !== undefined && found?.displayValue !== null) {
      const parsed = parseFloat(String(found.displayValue).replace(/[^0-9.-]/g, ''));
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return undefined;
}

function poissonPmf(k: number, lambda: number): number {
  let fact = 1;
  for (let i = 2; i <= k; i++) fact *= i;
  return (Math.pow(lambda, k) * Math.exp(-lambda)) / fact;
}

/**
 * Dixon-Coles bivariate Poisson scoreline probability matrix (0..9 goals per side).
 * Applies low-score correlation adjustment tau(i, j, lambdaH, lambdaA, rho) to
 * (0,0), (1,0), (0,1), (1,1) and renormalizes so the matrix sums strictly to 1.
 */
export function computeDixonColesMatrix(
  lambdaHome: number,
  lambdaAway: number,
  rho = -0.08,
  maxGoals = 9
): number[][] {
  const lh = Math.max(0.15, Math.min(4.8, lambdaHome));
  const la = Math.max(0.15, Math.min(4.5, lambdaAway));
  const matrix: number[][] = [];
  let sum = 0;

  for (let i = 0; i <= maxGoals; i++) {
    const row: number[] = [];
    const pHome = poissonPmf(i, lh);
    for (let j = 0; j <= maxGoals; j++) {
      let tau = 1;
      if (i === 0 && j === 0) tau = Math.max(0.1, 1 - lh * la * rho);
      else if (i === 0 && j === 1) tau = Math.max(0.1, 1 + lh * rho);
      else if (i === 1 && j === 0) tau = Math.max(0.1, 1 + la * rho);
      else if (i === 1 && j === 1) tau = Math.max(0.1, 1 - rho);

      const prob = Math.max(0, pHome * poissonPmf(j, la) * tau);
      row.push(prob);
      sum += prob;
    }
    matrix.push(row);
  }

  if (sum > 0) {
    for (let i = 0; i <= maxGoals; i++) {
      for (let j = 0; j <= maxGoals; j++) {
        matrix[i][j] /= sum;
      }
    }
  }
  return matrix;
}

/**
 * Computes time-decayed expected attack & defense strength from up to 10 recent games,
 * blending actual goals (65%) with a shot-quality & possession proxy (35%).
 */
export function estimateTeamStrength(
  recentGames: RecentMatchStat[],
  isTargetHome: boolean
): { attack: number; defense: number } {
  const LEAGUE_AVG_GOALS = 1.32;
  if (!recentGames || recentGames.length === 0) {
    return { attack: LEAGUE_AVG_GOALS, defense: LEAGUE_AVG_GOALS };
  }

  let weightSum = 0;
  let weightedFor = 0;
  let weightedAgainst = 0;

  recentGames.forEach((g, idx) => {
    // Recency exponential decay (idx=0 is most recent) + mild venue relevance boost
    const decay = Math.exp(-0.12 * idx);
    const venueBoost = g.isHome === isTargetHome ? 1.25 : 0.9;
    const w = decay * venueBoost;

    let effectiveGoalsFor = g.teamGoals;
    if (
      typeof g.shotsOnTarget === 'number' ||
      typeof g.totalShots === 'number' ||
      typeof g.possessionPct === 'number'
    ) {
      const sot = g.shotsOnTarget ?? g.teamGoals * 2.2;
      const totalShots = g.totalShots ?? sot * 2.5;
      const offTarget = Math.max(0, totalShots - sot);
      const corners = g.corners ?? 4.5;
      const possAdj = typeof g.possessionPct === 'number' ? (g.possessionPct - 50) * 0.005 : 0;
      const shotProxy = Math.max(0.2, 0.28 * sot + 0.05 * offTarget + 0.03 * corners + possAdj);
      effectiveGoalsFor = 0.65 * g.teamGoals + 0.35 * shotProxy;
    }

    weightedFor += effectiveGoalsFor * w;
    weightedAgainst += g.opponentGoals * w;
    weightSum += w;
  });

  const rawAttack = weightSum > 0 ? weightedFor / weightSum : LEAGUE_AVG_GOALS;
  const rawDefense = weightSum > 0 ? weightedAgainst / weightSum : LEAGUE_AVG_GOALS;

  // Bayesian shrinkage toward league average when fewer than 10 games exist
  const n = recentGames.length;
  const shrink = n / (n + 2.5);
  return {
    attack: shrink * rawAttack + (1 - shrink) * LEAGUE_AVG_GOALS,
    defense: shrink * rawDefense + (1 - shrink) * LEAGUE_AVG_GOALS
  };
}

function summarizeTeamStats(teamName: string, games: RecentMatchStat[]): TeamAggregateStats {
  const n = games.length;
  if (n === 0) {
    return {
      teamName,
      gamesAnalyzed: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      form: [],
      avgGoalsFor: 0,
      avgGoalsAgainst: 0,
      avgPossessionPct: null,
      avgShots: null,
      avgShotsOnTarget: null,
      avgCorners: null,
      cleanSheets: 0,
      bttsRate: 0,
      over25Rate: 0
    };
  }

  let wins = 0;
  let draws = 0;
  let losses = 0;
  let goalsFor = 0;
  let goalsAgainst = 0;
  let cleanSheets = 0;
  let bttsCount = 0;
  let over25Count = 0;

  const possVals: number[] = [];
  const shotVals: number[] = [];
  const sotVals: number[] = [];
  const cornerVals: number[] = [];

  for (const g of games) {
    if (g.result === 'W') wins++;
    else if (g.result === 'D') draws++;
    else losses++;

    goalsFor += g.teamGoals;
    goalsAgainst += g.opponentGoals;
    if (g.opponentGoals === 0) cleanSheets++;
    if (g.teamGoals > 0 && g.opponentGoals > 0) bttsCount++;
    if (g.teamGoals + g.opponentGoals >= 3) over25Count++;

    if (typeof g.possessionPct === 'number') possVals.push(g.possessionPct);
    if (typeof g.totalShots === 'number') shotVals.push(g.totalShots);
    if (typeof g.shotsOnTarget === 'number') sotVals.push(g.shotsOnTarget);
    if (typeof g.corners === 'number') cornerVals.push(g.corners);
  }

  const avg = (arr: number[]) =>
    arr.length > 0 ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1)) : null;

  return {
    teamName,
    gamesAnalyzed: n,
    wins,
    draws,
    losses,
    form: games.slice(0, 5).map((g) => g.result),
    avgGoalsFor: Number((goalsFor / n).toFixed(2)),
    avgGoalsAgainst: Number((goalsAgainst / n).toFixed(2)),
    avgPossessionPct: avg(possVals),
    avgShots: avg(shotVals),
    avgShotsOnTarget: avg(sotVals),
    avgCorners: avg(cornerVals),
    cleanSheets,
    bttsRate: Number((bttsCount / n).toFixed(2)),
    over25Rate: Number((over25Count / n).toFixed(2))
  };
}

/**
 * Computes all 20 requested betting markets from the Dixon-Coles probability matrix,
 * joins live DraftKings odds (plus market-calibrated fallback odds for alt lines),
 * and ranks by best betting value (EV = P * Odds - 1).
 */
export function calculateMatchMarkets(params: {
  homeTeam: string;
  awayTeam: string;
  lambdaHome: number;
  lambdaAway: number;
  liveOdds: Record<string, number>;
}): MarketProbabilityItem[] {
  const { homeTeam, awayTeam, lambdaHome, lambdaAway, liveOdds } = params;
  const matrix = computeDixonColesMatrix(lambdaHome, lambdaAway);

  // If we have live 1X2 + Over/Under 2.5 odds, derive a market-implied Poisson calibration
  // so alternate total lines (1.5, 3.5, 4.5, 5.5) get realistic bookmaker odds too.
  let marketMatrix: number[][] | null = null;
  if (liveOdds['1'] && liveOdds['2'] && liveOdds['OVER_2.5_GOALS']) {
    const pH = 1 / liveOdds['1'];
    const pA = 1 / liveOdds['2'];
    const pD = liveOdds['X'] ? 1 / liveOdds['X'] : 0.27;
    const norm = pH + pA + pD;
    const shareH = Math.max(0.22, Math.min(0.78, (pH + 0.5 * pD) / norm));
    const pOver25 = Math.max(0.15, Math.min(0.85, 1 / liveOdds['OVER_2.5_GOALS'] / 1.04));
    // Invert Poisson P(Total >= 3) = pOver25 to approximate market total lambda
    let mktTotal = 2.5;
    for (let t = 1.0; t <= 4.6; t += 0.05) {
      const pUnder = (1 + t + (t * t) / 2) * Math.exp(-t);
      if (1 - pUnder >= pOver25) {
        mktTotal = t;
        break;
      }
    }
    marketMatrix = computeDixonColesMatrix(mktTotal * shareH, mktTotal * (1 - shareH));
  }

  const sumMatrix = (m: number[][], pred: (h: number, a: number) => boolean): number => {
    let total = 0;
    for (let h = 0; h < m.length; h++) {
      for (let a = 0; a < m[h].length; a++) {
        if (pred(h, a)) total += m[h][a];
      }
    }
    return Math.max(0.005, Math.min(0.995, total));
  };

  const defs: Array<{
    code: string;
    label: string;
    category: 'RESULT' | 'GOALS';
    spokenText: string;
    pred: (h: number, a: number) => boolean;
  }> = [
    { code: '1', label: `${homeTeam} Win`, category: 'RESULT', spokenText: `${homeTeam} to win`, pred: (h, a) => h > a },
    { code: '2', label: `${awayTeam} Win`, category: 'RESULT', spokenText: `${awayTeam} to win`, pred: (h, a) => h < a },
    { code: 'X', label: 'Draw', category: 'RESULT', spokenText: `A draw between ${homeTeam} and ${awayTeam}`, pred: (h, a) => h === a },
    { code: '1X', label: `${homeTeam} Double Chance (1X)`, category: 'RESULT', spokenText: `${homeTeam} to win or draw`, pred: (h, a) => h >= a },
    { code: 'X2', label: `${awayTeam} Double Chance (X2)`, category: 'RESULT', spokenText: `${awayTeam} to win or draw`, pred: (h, a) => h <= a },
    { code: 'OVER_1.5_GOALS', label: 'Total Goals Over 1.5', category: 'GOALS', spokenText: 'Over 1.5 total goals', pred: (h, a) => h + a >= 2 },
    { code: 'OVER_2.5_GOALS', label: 'Total Goals Over 2.5', category: 'GOALS', spokenText: 'Over 2.5 total goals', pred: (h, a) => h + a >= 3 },
    { code: 'OVER_3.5_GOALS', label: 'Total Goals Over 3.5', category: 'GOALS', spokenText: 'Over 3.5 total goals', pred: (h, a) => h + a >= 4 },
    { code: 'OVER_4.5_GOALS', label: 'Total Goals Over 4.5', category: 'GOALS', spokenText: 'Over 4.5 total goals', pred: (h, a) => h + a >= 5 },
    { code: 'UNDER_2.5_GOALS', label: 'Total Goals Under 2.5', category: 'GOALS', spokenText: 'Under 2.5 total goals', pred: (h, a) => h + a <= 2 },
    { code: 'UNDER_3.5_GOALS', label: 'Total Goals Under 3.5', category: 'GOALS', spokenText: 'Under 3.5 total goals', pred: (h, a) => h + a <= 3 },
    { code: 'UNDER_4.5_GOALS', label: 'Total Goals Under 4.5', category: 'GOALS', spokenText: 'Under 4.5 total goals', pred: (h, a) => h + a <= 4 },
    { code: 'UNDER_5.5_GOALS', label: 'Total Goals Under 5.5', category: 'GOALS', spokenText: 'Under 5.5 total goals', pred: (h, a) => h + a <= 5 },
    { code: 'HOME_OVER_0.5_GOALS', label: `${homeTeam} Over 0.5 Goals`, category: 'GOALS', spokenText: `${homeTeam} over 0.5 goals`, pred: (h) => h >= 1 },
    { code: 'HOME_OVER_1.5_GOALS', label: `${homeTeam} Over 1.5 Goals`, category: 'GOALS', spokenText: `${homeTeam} over 1.5 goals`, pred: (h) => h >= 2 },
    { code: 'HOME_OVER_2.5_GOALS', label: `${homeTeam} Over 2.5 Goals`, category: 'GOALS', spokenText: `${homeTeam} over 2.5 goals`, pred: (h) => h >= 3 },
    { code: 'AWAY_OVER_0.5_GOALS', label: `${awayTeam} Over 0.5 Goals`, category: 'GOALS', spokenText: `${awayTeam} over 0.5 goals`, pred: (_, a) => a >= 1 },
    { code: 'AWAY_OVER_1.5_GOALS', label: `${awayTeam} Over 1.5 Goals`, category: 'GOALS', spokenText: `${awayTeam} over 1.5 goals`, pred: (_, a) => a >= 2 },
    { code: 'AWAY_OVER_2.5_GOALS', label: `${awayTeam} Over 2.5 Goals`, category: 'GOALS', spokenText: `${awayTeam} over 2.5 goals`, pred: (_, a) => a >= 3 },
    { code: 'BTTS_YES', label: 'Both Teams to Score (Yes)', category: 'GOALS', spokenText: 'Both teams to score', pred: (h, a) => h >= 1 && a >= 1 }
  ];

  // Derive Double Chance live odds from 1X2 if spread wasn't ±0.5
  const effectiveLiveOdds: Record<string, number> = { ...liveOdds };
  if (!effectiveLiveOdds['1X'] && effectiveLiveOdds['1'] && effectiveLiveOdds['X']) {
    const implied = 1 / effectiveLiveOdds['1'] + 1 / effectiveLiveOdds['X'];
    if (implied > 0 && implied < 1) {
      effectiveLiveOdds['1X'] = Number((1 / (implied * 1.03)).toFixed(2));
    }
  }
  if (!effectiveLiveOdds['X2'] && effectiveLiveOdds['2'] && effectiveLiveOdds['X']) {
    const implied = 1 / effectiveLiveOdds['2'] + 1 / effectiveLiveOdds['X'];
    if (implied > 0 && implied < 1) {
      effectiveLiveOdds['X2'] = Number((1 / (implied * 1.03)).toFixed(2));
    }
  }

  const markets: MarketProbabilityItem[] = defs.map((d) => {
    const probability = Number(sumMatrix(matrix, d.pred).toFixed(4));
    let decimalOdds: number | null = effectiveLiveOdds[d.code] ?? null;
    let oddsSource: 'live' | 'calibrated' | 'none' = decimalOdds ? 'live' : 'none';

    if (!decimalOdds && marketMatrix) {
      const mktProb = sumMatrix(marketMatrix, d.pred);
      // Apply standard ~5% bookmaker margin
      const fairWithVig = Math.max(1.03, Math.min(25, 1 / (mktProb * 1.05)));
      decimalOdds = Number(fairWithVig.toFixed(2));
      oddsSource = 'calibrated';
    }

    const impliedProbability = decimalOdds ? Number((1 / decimalOdds).toFixed(4)) : null;
    const expectedValue = decimalOdds ? Number((probability * decimalOdds - 1).toFixed(4)) : null;
    // Risk-adjusted value: combines betting value (probability * decimalOdds) with safety (probability)
    // so valuable, lower-risk markets rank ahead of risky longshots.
    const valueScore = decimalOdds
      ? Number((probability * probability * decimalOdds).toFixed(4))
      : Number((probability * probability).toFixed(4));

    return {
      code: d.code,
      label: d.label,
      category: d.category,
      spokenText: d.spokenText,
      probability,
      decimalOdds,
      oddsSource,
      impliedProbability,
      expectedValue,
      valueScore
    };
  });

  // Default sort: Best Betting Value (highest valueScore = probability * decimalOdds) first
  markets.sort((a, b) => b.valueScore - a.valueScore || b.probability - a.probability);
  return markets;
}

export class MatchAnalyticsService {
  /**
   * Fetches up to 10 most recent completed matches for a team in a league,
   * enriched with boxscore stats (possession, shots, shots on target, corners).
   */
  private static async fetchTeamLast10Games(
    leagueCode: string,
    teamId: string
  ): Promise<RecentMatchStat[]> {
    const cacheKey = `all:${teamId}`;
    const cached = teamRecentCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }

    // Query ESPN across all competitions first; fall back to specific leagueCode if empty
    let schedData = await fetchJsonWithTimeout(
      `https://site.api.espn.com/apis/site/v2/sports/soccer/all/teams/${teamId}/schedule?fixture=false`,
      7000
    );
    let rawEvents: any[] = Array.isArray(schedData?.events) ? schedData.events : [];
    if (rawEvents.length === 0) {
      schedData = await fetchJsonWithTimeout(
        `https://site.api.espn.com/apis/site/v2/sports/soccer/${leagueCode}/teams/${teamId}/schedule?fixture=false`,
        7000
      );
      rawEvents = Array.isArray(schedData?.events) ? schedData.events : [];
    }

    // Filter completed events and sort newest first
    const completed = rawEvents
      .filter((ev) => ev?.competitions?.[0]?.status?.type?.completed === true)
      .sort((a, b) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime())
      .slice(0, 10);

    // Enrich with /summary boxscore in parallel (max 10 lightweight requests)
    const enriched = await Promise.all(
      completed.map(async (ev): Promise<RecentMatchStat | null> => {
        const comp = ev.competitions?.[0];
        const competitors: any[] = comp?.competitors || [];
        const teamEntry = competitors.find((c) => String(c?.team?.id || c?.id) === String(teamId));
        const oppEntry = competitors.find((c) => String(c?.team?.id || c?.id) !== String(teamId));
        if (!teamEntry || !oppEntry) return null;

        const isHome = teamEntry.homeAway === 'home';
        const teamGoals = parseInt(String(teamEntry.score?.value ?? teamEntry.score ?? '0'), 10) || 0;
        const opponentGoals = parseInt(String(oppEntry.score?.value ?? oppEntry.score ?? '0'), 10) || 0;
        const result: 'W' | 'D' | 'L' =
          teamGoals > opponentGoals ? 'W' : teamGoals < opponentGoals ? 'L' : 'D';

        let possessionPct: number | undefined;
        let totalShots: number | undefined;
        let shotsOnTarget: number | undefined;
        let corners: number | undefined;
        let closingMoneylineDecimal: number | undefined;

        const eventId = String(ev.id || '');
        if (eventId) {
          const sum = await fetchJsonWithTimeout(
            `https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event=${eventId}`,
            5000
          );
          const boxTeams: any[] = sum?.boxscore?.teams || [];
          const myBox = boxTeams.find((bt) => String(bt?.team?.id) === String(teamId));
          if (myBox?.statistics) {
            possessionPct = parseStatNumber(myBox.statistics, ['possessionPct']);
            totalShots = parseStatNumber(myBox.statistics, ['totalShots']);
            shotsOnTarget = parseStatNumber(myBox.statistics, ['shotsOnTarget']);
            corners = parseStatNumber(myBox.statistics, ['wonCorners']);
          }
          const oddsObj = sum?.odds?.[0];
          const mlRaw = isHome ? oddsObj?.homeTeamOdds?.moneyLine : oddsObj?.awayTeamOdds?.moneyLine;
          const dec = americanToDecimal(mlRaw);
          if (dec) closingMoneylineDecimal = dec;
        }

        return {
          eventId,
          date: ev.date || '',
          competition: ev.seasonType?.name || comp?.league?.name || leagueCode.toUpperCase(),
          isHome,
          opponent: oppEntry.team?.displayName || oppEntry.team?.shortDisplayName || 'Opponent',
          opponentLogo: oppEntry.team?.logos?.[0]?.href || oppEntry.team?.logo,
          teamGoals,
          opponentGoals,
          result,
          possessionPct,
          totalShots,
          shotsOnTarget,
          corners,
          closingMoneylineDecimal
        };
      })
    );

    const valid = enriched.filter((x): x is RecentMatchStat => Boolean(x));
    teamRecentCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, data: valid });
    return valid;
  }

  /**
   * Fetches live DraftKings main odds + propBets (BTTS & Team Total Goals) from ESPN Core API.
   */
  private static async fetchLiveUpcomingOdds(
    leagueCode: string,
    eventId: string,
    homeTeamId?: string,
    awayTeamId?: string
  ): Promise<LiveOddsMap> {
    const odds: Record<string, number> = {};
    let provider: string | null = null;

    if (!eventId) return { provider, odds };

    const coreBase = `https://sports.core.api.espn.com/v2/sports/soccer/leagues/${leagueCode}/events/${eventId}/competitions/${eventId}/odds`;
    const [coreOdds, propBets] = await Promise.all([
      fetchJsonWithTimeout(coreBase, 6000),
      fetchJsonWithTimeout(`${coreBase}/100/propBets?lang=en&region=us&limit=1000`, 6500)
    ]);

    const mainItem = coreOdds?.items?.[0];
    if (mainItem) {
      provider = mainItem.provider?.name || 'DraftKings';
      const homeMl = mainItem.homeTeamOdds?.current?.moneyLine?.decimal ?? americanToDecimal(mainItem.homeTeamOdds?.moneyLine);
      const awayMl = mainItem.awayTeamOdds?.current?.moneyLine?.decimal ?? americanToDecimal(mainItem.awayTeamOdds?.moneyLine);
      const drawMl = mainItem.current?.draw?.decimal ?? americanToDecimal(mainItem.drawOdds?.moneyLine);

      if (homeMl) odds['1'] = Number(homeMl.toFixed(2));
      if (awayMl) odds['2'] = Number(awayMl.toFixed(2));
      if (drawMl) odds['X'] = Number(drawMl.toFixed(2));

      // Point spread +0.5 directly equals Double Chance (1X or X2)
      const spreadVal = mainItem.spread;
      const homeSpreadDec = mainItem.homeTeamOdds?.current?.pointSpread?.decimal ?? americanToDecimal(mainItem.homeTeamOdds?.spreadOdds);
      const awaySpreadDec = mainItem.awayTeamOdds?.current?.pointSpread?.decimal ?? americanToDecimal(mainItem.awayTeamOdds?.spreadOdds);
      if (spreadVal === 0.5 && homeSpreadDec) odds['1X'] = Number(homeSpreadDec.toFixed(2));
      if (spreadVal === -0.5 && awaySpreadDec) odds['X2'] = Number(awaySpreadDec.toFixed(2));

      // Total Goals Over/Under line (usually 2.5)
      const totalLine = mainItem.overUnder;
      const overDec = mainItem.current?.over?.decimal ?? americanToDecimal(mainItem.overOdds);
      const underDec = mainItem.current?.under?.decimal ?? americanToDecimal(mainItem.underOdds);
      if (typeof totalLine === 'number' && Number.isFinite(totalLine)) {
        if (overDec) odds[`OVER_${totalLine}_GOALS`] = Number(overDec.toFixed(2));
        if (underDec) odds[`UNDER_${totalLine}_GOALS`] = Number(underDec.toFixed(2));
      }
    }

    // Parse PropBets for BTTS & Team Total Goals (0.5, 1.5, 2.5)
    const propItems: any[] = Array.isArray(propBets?.items) ? propBets.items : [];
    const bttsOdds: number[] = [];
    const teamCandidates: Record<string, Record<number, number[]>> = {};

    for (const item of propItems) {
      const typeName = String(item?.type?.name || '').toLowerCase();
      const overDecimal = item?.current?.over?.decimal ?? americanToDecimal(item?.current?.over?.american);

      if (typeName === 'both teams to score' && overDecimal) {
        bttsOdds.push(Number(overDecimal.toFixed(2)));
      } else if (typeName === 'team total goals' && overDecimal) {
        const targetVal = parseFloat(String(item?.current?.target?.value ?? item?.current?.target?.displayValue ?? ''));
        if (![0.5, 1.5, 2.5, 3.5].includes(targetVal)) continue;

        const teamRef = String(item?.team?.$ref || '');
        const teamIdMatch = teamRef.match(/\/teams\/(\d+)/);
        const refTeamId = teamIdMatch ? teamIdMatch[1] : '';
        if (!refTeamId) continue;

        if (!teamCandidates[refTeamId]) teamCandidates[refTeamId] = {};
        if (!teamCandidates[refTeamId][targetVal]) teamCandidates[refTeamId][targetVal] = [];
        teamCandidates[refTeamId][targetVal].push(Number(overDecimal.toFixed(2)));
      }
    }

    const assignTeamOverOdds = (teamId: string | undefined, prefix: 'HOME' | 'AWAY') => {
      if (!teamId || !teamCandidates[String(teamId)]) return;
      const byTarget = teamCandidates[String(teamId)];
      const overMap = resolveTeamTotalOverOdds(byTarget);
      for (const line of [0.5, 1.5, 2.5]) {
        if (overMap[line]) {
          odds[`${prefix}_OVER_${line}_GOALS`] = overMap[line];
        }
      }
    };

    assignTeamOverOdds(homeTeamId, 'HOME');
    assignTeamOverOdds(awayTeamId, 'AWAY');

    // ESPN lists BTTS Yes & No as two items; DraftKings returns Yes first
    if (bttsOdds.length > 0) {
      odds['BTTS_YES'] = bttsOdds[0];
    }

    return { provider, odds };
  }

  /**
   * Computes full match analytics (probabilities, live odds, EV, last 10 games, team stats).
   */
  public static async getMatchAnalytics(input: MatchAnalyticsInput): Promise<MatchAnalyticsResponse> {
    const cleanEventId = input.espnEventId || input.gameId.replace(/^espn_/, '');
    const leagueCode = resolveLeagueCode(input.competition, input.espnLeagueCode);
    const cacheKey = `${leagueCode}:${cleanEventId}:${input.homeTeam}:${input.awayTeam}`;

    const cached = analyticsCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }

    // Resolve team IDs from ESPN event summary if they weren't supplied by the client
    let homeTeamId = input.homeTeamId;
    let awayTeamId = input.awayTeamId;

    if ((!homeTeamId || !awayTeamId) && /^\d+$/.test(cleanEventId)) {
      const summary = await fetchJsonWithTimeout(
        `https://site.api.espn.com/apis/site/v2/sports/soccer/${leagueCode}/summary?event=${cleanEventId}`,
        6000
      );
      const competitors: any[] = summary?.header?.competitions?.[0]?.competitors || [];
      const h = competitors.find((c) => c.homeAway === 'home') || competitors[0];
      const a = competitors.find((c) => c.homeAway === 'away') || competitors[1];
      if (!homeTeamId && h?.id) homeTeamId = String(h.id);
      if (!awayTeamId && a?.id) awayTeamId = String(a.id);
    }

    const [homeRecentGames, awayRecentGames, liveOddsData] = await Promise.all([
      homeTeamId ? this.fetchTeamLast10Games(leagueCode, homeTeamId) : Promise.resolve([]),
      awayTeamId ? this.fetchTeamLast10Games(leagueCode, awayTeamId) : Promise.resolve([]),
      /^\d+$/.test(cleanEventId)
        ? this.fetchLiveUpcomingOdds(leagueCode, cleanEventId, homeTeamId, awayTeamId)
        : Promise.resolve({ provider: null, odds: {} })
    ]);

    const LEAGUE_AVG = 1.32;
    const BASE_HOME = 1.42;
    const BASE_AWAY = 1.16;

    const homeStr = estimateTeamStrength(homeRecentGames, true);
    const awayStr = estimateTeamStrength(awayRecentGames, false);

    const lambdaHome = Number(
      Math.max(0.25, Math.min(4.2, BASE_HOME * (homeStr.attack / LEAGUE_AVG) * (awayStr.defense / LEAGUE_AVG))).toFixed(2)
    );
    const lambdaAway = Number(
      Math.max(0.20, Math.min(3.8, BASE_AWAY * (awayStr.attack / LEAGUE_AVG) * (homeStr.defense / LEAGUE_AVG))).toFixed(2)
    );

    const markets = calculateMatchMarkets({
      homeTeam: input.homeTeam,
      awayTeam: input.awayTeam,
      lambdaHome,
      lambdaAway,
      liveOdds: liveOddsData.odds
    });

    // Best betting value pick: prefer markets with >= 40% probability so auto-pick avoids extreme longshots
    const qualifiedBest = markets.find((m) => m.probability >= 0.40) || markets[0] || null;

    const homeStats = summarizeTeamStats(input.homeTeam, homeRecentGames);
    const awayStats = summarizeTeamStats(input.awayTeam, awayRecentGames);

    const bestValueReason = qualifiedBest
      ? `${qualifiedBest.label} carries a ${Math.round(qualifiedBest.probability * 100)}% model probability${
          qualifiedBest.decimalOdds
            ? ` at ${qualifiedBest.decimalOdds.toFixed(2)} odds (${
                qualifiedBest.expectedValue !== null && qualifiedBest.expectedValue >= 0 ? '+' : ''
              }${((qualifiedBest.expectedValue ?? 0) * 100).toFixed(1)}% EV)`
            : ''
        }, backed by ${input.homeTeam}'s ${homeStats.avgGoalsFor.toFixed(1)} GPG and ${input.awayTeam}'s ${awayStats.avgGoalsFor.toFixed(1)} GPG over their last 10 matches.`
      : '';

    const response: MatchAnalyticsResponse = {
      gameId: input.gameId,
      homeTeam: input.homeTeam,
      awayTeam: input.awayTeam,
      competition: input.competition || leagueCode.toUpperCase(),
      expectedGoals: {
        home: lambdaHome,
        away: lambdaAway,
        total: Number((lambdaHome + lambdaAway).toFixed(2))
      },
      oddsProvider: liveOddsData.provider,
      markets,
      bestValuePick: qualifiedBest,
      bestValueReason,
      homeRecentGames,
      awayRecentGames,
      homeStats,
      awayStats
    };

    analyticsCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, data: response });
    return response;
  }
}
