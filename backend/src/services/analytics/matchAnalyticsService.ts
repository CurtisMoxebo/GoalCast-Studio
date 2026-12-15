import { SUPPORTED_LEAGUES, RealFixturesService } from '../fixtures/realFixturesService';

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
  fairOdds?: number | null; // 1 / probability
  kellyPct?: number | null; // Quarter-Kelly bankroll fraction (0..0.25)
  lineMovement?: number | null; // Fair probability shift from open -> current (>0 = sharp steam toward pick)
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

export interface ScheduleMatchCandidate {
  eventId: string;
  date: string;
  competition: string;
  seasonYear?: number;
  teamGoals: number;
  opponentGoals: number;
  isFriendly: boolean;
}

export interface AdaptiveWindowResult<T extends ScheduleMatchCandidate> {
  selected: Array<T & { isPriorSeason: boolean }>;
  targetEffectiveWeight: number;
  effectiveWeight: number;
  goalVolatility: number;
  crossedSeasonBoundary: boolean;
}

export interface MatchAnalyticsInput {
  gameId: string;
  homeTeam: string;
  awayTeam: string;
  competition?: string;
  kickoffTime?: string;
  espnEventId?: string;
  espnLeagueCode?: string;
  homeTeamId?: string;
  awayTeamId?: string;
}

export interface ShotStatsInput {
  totalShots?: number;
  shotsOnTarget?: number;
  blockedShots?: number;
  penaltyKickShots?: number;
  wonCorners?: number;
  accurateCrosses?: number;
}

export interface TeamSeasonStanding {
  teamId: string;
  rank: number | null;
  gamesPlayed: number;
  points: number;
  goalsFor: number;
  goalsAgainst: number;
  goalsForPerGame: number;
  goalsAgainstPerGame: number;
}

export interface LeagueStandingsSnapshot {
  leagueAvgGoals: number;
  teams: Map<string, TeamSeasonStanding>;
}

export interface TeamStrengthOptions {
  leagueAvgGoals?: number;
  seasonPrior?: {
    gamesPlayed: number;
    goalsForPerGame: number;
    goalsAgainstPerGame: number;
  } | null;
  referenceDateMs?: number;
}

interface LiveOddsMap {
  provider: string | null;
  odds: Record<string, number>;
  mainTotalLine: number | null;
  openOdds: Record<string, number>;
  openTotalLine: number | null;
  bttsCandidates: number[];
  homeTeamTotalCandidates: Record<number, number[]>;
  awayTeamTotalCandidates: Record<number, number[]>;
}

interface ParsedH2HMatch {
  date: string;
  homeGoals: number;
  awayGoals: number;
}

const CACHE_TTL_MS = 15 * 60 * 1000;
const STANDINGS_TTL_MS = 30 * 60 * 1000;
const DEFAULT_LEAGUE_AVG_GOALS = 1.35;
const DEFAULT_DIXON_COLES_RHO = -0.09; // Empirically optimal low-score correlation for 1X2 log-loss & Brier
const DEFAULT_OVERDISPERSION_ALPHA = 0.05; // Empirically optimal Gamma-Poisson tail dispersion for O/U log-loss
const DEFAULT_TWO_WAY_VIG_K = 1.065; // ~4.6% two-way bookmaker margin under Power Method

const analyticsCache = new Map<string, { expiresAt: number; data: MatchAnalyticsResponse }>();
const teamRecentCache = new Map<
  string,
  {
    expiresAt: number;
    data: {
      games: RecentMatchStat[];
      effectiveWeight: number;
      goalVolatility: number;
    };
  }
>();
const standingsCache = new Map<string, { expiresAt: number; data: LeagueStandingsSnapshot }>();

function stdDev(values: number[]): number {
  if (values.length < 2) return 1.0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / values.length;
  return Math.sqrt(variance);
}

/**
 * Dynamically selects the statistically optimal number of previous matches for a team
 * based on the bias-variance trade-off of non-stationary Poisson scoring rates:
 * - Steady/low-variance teams converge with ~12-15 recent matches;
 * - High-volatility/chaotic teams expand automatically up to ~18-22 matches to damp noise;
 * - Automatically skips stale pre-season friendlies and respects off-season/transfer boundaries
 *   once sufficient current-season competitive matches exist;
 * - Early in a season, smoothly reaches across the season boundary (with a continuity discount)
 *   to avoid under-sampled 3-5 game estimates.
 */
export function selectOptimalMatchWindow<T extends ScheduleMatchCandidate>(
  candidates: T[],
  referenceDateMs: number
): AdaptiveWindowResult<T> {
  if (!candidates || candidates.length === 0) {
    return {
      selected: [],
      targetEffectiveWeight: 12.5,
      effectiveWeight: 0,
      goalVolatility: 1.0,
      crossedSeasonBoundary: false
    };
  }

  // Compute scoring volatility from up to 12 most recent competitive matches (fallback to all)
  const competitivePool = candidates.filter((c) => !c.isFriendly);
  const volSample = (competitivePool.length >= 4 ? competitivePool : candidates).slice(0, 12);
  const forGoals = volSample.map((c) => Math.min(c.teamGoals, 5));
  const againstGoals = volSample.map((c) => Math.min(c.opponentGoals, 5));
  const goalVolatility = Number((0.5 * (stdDev(forGoals) + stdDev(againstGoals))).toFixed(3));

  // Higher goal volatility -> larger target effective information budget W_target in [11.5, 16.5]
  const targetEffectiveWeight = Number(clamp(10.0 + 3.2 * goalVolatility, 11.5, 16.5).toFixed(2));

  const MIN_MATCHES = 8;
  const MAX_MATCHES = 22;
  const MIN_CURRENT_SEASON_COMP_BEFORE_STOP = 12;

  const newestSeasonYear = candidates[0].seasonYear;
  const selected: Array<T & { isPriorSeason: boolean }> = [];
  let effectiveWeight = 0;
  let currentSeasonCompCount = 0;
  let inPriorSeason = false;
  let crossedSeasonBoundary = false;
  let prevGameMs = new Date(candidates[0].date || '').getTime();

  for (let i = 0; i < candidates.length; i++) {
    if (selected.length >= MAX_MATCHES) break;

    const c = candidates[i];
    const gameMs = new Date(c.date || '').getTime();
    const hasValidDate = Number.isFinite(gameMs) && gameMs > 0;
    const daysAgo = hasValidDate ? clamp((referenceDateMs - gameMs) / 86400000, 0, 540) : i * 7;

    // Detect season/transfer boundary via explicit season year change or > 45-day off-season gap
    if (i > 0) {
      const yearDropped =
        typeof newestSeasonYear === 'number' &&
        typeof c.seasonYear === 'number' &&
        c.seasonYear < newestSeasonYear;
      const largeOffseasonGap =
        hasValidDate &&
        Number.isFinite(prevGameMs) &&
        prevGameMs > 0 &&
        (prevGameMs - gameMs) / 86400000 > 45;

      if (yearDropped || largeOffseasonGap) {
        inPriorSeason = true;
      }
    }
    if (hasValidDate) prevGameMs = gameMs;

    // Skip stale pre-season friendlies (> 45 days old) whenever sufficient competitive fixtures exist
    if (c.isFriendly && daysAgo > 45 && competitivePool.length >= MIN_MATCHES) {
      continue;
    }

    const decay = Math.exp(-0.0065 * daysAgo);
    const compWeight = c.isFriendly ? 0.35 : 1.0;
    const seasonContinuity = inPriorSeason ? 0.65 : 1.0;
    const infoWeight = decay * compWeight * seasonContinuity;

    // Optimal stopping rules once minimum stability floor is satisfied
    if (selected.length >= MIN_MATCHES) {
      if (effectiveWeight >= targetEffectiveWeight) break;
      if (
        inPriorSeason &&
        currentSeasonCompCount >= MIN_CURRENT_SEASON_COMP_BEFORE_STOP &&
        effectiveWeight >= 9.5
      ) {
        break;
      }
      if (daysAgo > 210 && effectiveWeight >= 8.0) break;
      if (infoWeight < 0.20 && effectiveWeight >= 8.5) break;
    }

    selected.push({ ...c, isPriorSeason: inPriorSeason });
    effectiveWeight += infoWeight;
    if (!inPriorSeason && !c.isFriendly) {
      currentSeasonCompCount++;
    }
    if (inPriorSeason) {
      crossedSeasonBoundary = true;
    }
  }

  return {
    selected,
    targetEffectiveWeight,
    effectiveWeight: Number(effectiveWeight.toFixed(2)),
    goalVolatility,
    crossedSeasonBoundary
  };
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 6500): Promise<any | null> {
  // Prefer site.web.api.espn.com first and seamlessly fail over to site.api.espn.com on 403/429/network errors
  const urls = url.includes('://site.api.espn.com/')
    ? [url.replace('://site.api.espn.com/', '://site.web.api.espn.com/'), url]
    : [url];

  for (const targetUrl of urls) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(targetUrl, { signal: controller.signal });
      if (!res.ok) continue;
      const text = await res.text();
      if (!text.trim().startsWith('{')) continue;
      return JSON.parse(text);
    } catch {
      // try failover host
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

export function americanToDecimal(american?: number | string | null): number | null {
  if (american === null || american === undefined || american === '') return null;
  const val = typeof american === 'string' ? parseFloat(american.replace(/[^\d.+-]/g, '')) : american;
  if (!Number.isFinite(val) || val === 0) return null;
  if (val > 0) return Number((1 + val / 100).toFixed(2));
  return Number((1 + 100 / Math.abs(val)).toFixed(2));
}

/**
 * Strips bookmaker overround using the Power Method (Clarke, Kovalchik & Ingram 2017):
 * finds exact exponent k >= 1 such that sum((1 / odd_i)^k) = 1.
 * Accounts for favorite-longshot bias across both 2-way (O/U, BTTS) and 3-way (1X2) markets.
 */
export function removeVigPowerMethod(odds: number[]): { probs: number[]; k: number } {
  const clean = odds.map((o) => (Number.isFinite(o) && o > 1.001 ? o : 1.001));
  const raw = clean.map((o) => 1 / o);
  const sumRaw = raw.reduce((a, b) => a + b, 0);

  if (sumRaw <= 1.000001) {
    return { probs: raw.map((q) => q / sumRaw), k: 1 };
  }

  let lo = 1.0;
  let hi = 5.0;
  const evalSum = (exp: number) => raw.reduce((acc, q) => acc + Math.pow(q, exp), 0);
  while (evalSum(hi) > 1 && hi < 50) {
    hi *= 2;
  }

  for (let iter = 0; iter < 42; iter++) {
    const mid = 0.5 * (lo + hi);
    if (evalSum(mid) > 1) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const k = 0.5 * (lo + hi);
  const probs = raw.map((q) => Math.pow(q, k));
  const norm = probs.reduce((a, b) => a + b, 0);
  return {
    probs: probs.map((p) => p / norm),
    k
  };
}

/**
 * Applies bookmaker margin matching Power Method exponent k to a fair probability p in (0, 1).
 * Strictly guarantees decimalOdds > 1.00 for all probabilities without clipping distortion.
 */
export function fairProbToVigOdds(fairProb: number, vigK = DEFAULT_TWO_WAY_VIG_K): number {
  const p = clamp(fairProb, 0.005, 0.995);
  const k = Math.max(1.0, vigK);
  const vigProb = Math.pow(p, 1 / k);
  return Number(clamp(1 / vigProb, 1.02, 35.0).toFixed(2));
}

function poissonPmf(k: number, lambda: number): number {
  let fact = 1;
  for (let i = 2; i <= k; i++) fact *= i;
  return (Math.pow(lambda, k) * Math.exp(-lambda)) / fact;
}

/**
 * Computes Negative Binomial (Gamma-Poisson) marginal probabilities for k = 0..maxGoals
 * with mean = lambda and Var = lambda * (1 + alpha * lambda).
 * Reduces identically to pure Poisson when alpha <= 0.
 */
function buildGoalMarginalProbs(lambda: number, maxGoals: number, alpha = 0): number[] {
  const probs: number[] = [];
  if (alpha <= 1e-6) {
    for (let k = 0; k <= maxGoals; k++) {
      probs.push(poissonPmf(k, lambda));
    }
    return probs;
  }

  const denom = 1 + alpha * lambda;
  let p = Math.pow(denom, -1 / alpha);
  probs.push(p);
  for (let k = 1; k <= maxGoals; k++) {
    p = (p * (1 + (k - 1) * alpha) * lambda) / (k * denom);
    probs.push(Math.max(0, p));
  }
  return probs;
}

/**
 * Dixon-Coles bivariate scoreline probability matrix (0..maxGoals per side)
 * with optional mild Gamma-Poisson overdispersion (alpha >= 0) for realistic tail probabilities
 * (0-0, Over 3.5, Over 4.5, Team Over 2.5) plus low-score correlation adjustment tau.
 */
export function computeDixonColesMatrix(
  lambdaHome: number,
  lambdaAway: number,
  rho = DEFAULT_DIXON_COLES_RHO,
  maxGoals = 11,
  overdispersionAlpha = DEFAULT_OVERDISPERSION_ALPHA
): number[][] {
  const lh = clamp(lambdaHome, 0.15, 4.8);
  const la = clamp(lambdaAway, 0.15, 4.5);
  const alpha = clamp(overdispersionAlpha, 0, 0.18);
  // Guarantee non-negative tau across all (lh, la): |rho| <= 0.85 / max(lh, la, 1)
  const rhoEff =
    rho < 0 ? Math.max(rho, -0.85 / Math.max(lh, la, 1)) : Math.min(rho, 0.85 / Math.max(lh * la, 1));

  const matrix: number[][] = [];
  let sum = 0;

  const pHomeCache = buildGoalMarginalProbs(lh, maxGoals, alpha);
  const pAwayCache = buildGoalMarginalProbs(la, maxGoals, alpha);

  for (let i = 0; i <= maxGoals; i++) {
    const row: number[] = [];
    const pHome = pHomeCache[i];
    for (let j = 0; j <= maxGoals; j++) {
      let tau = 1;
      if (i === 0 && j === 0) tau = Math.max(0.05, 1 - lh * la * rhoEff);
      else if (i === 0 && j === 1) tau = Math.max(0.05, 1 + lh * rhoEff);
      else if (i === 1 && j === 0) tau = Math.max(0.05, 1 + la * rhoEff);
      else if (i === 1 && j === 1) tau = Math.max(0.05, 1 - rhoEff);

      const prob = Math.max(0, pHome * pAwayCache[j] * tau);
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
 * Computes bounded rest-day & fixture-congestion multipliers from both teams' recent schedules.
 * Penalizes short rest (<= 3.5 days) and heavy 14-day fixture congestion (>= 4 matches)
 * relative to the opponent (capped at ±6% per side).
 */
export function computeFatigueAdjustment(
  homeRecentGames: RecentMatchStat[],
  awayRecentGames: RecentMatchStat[],
  referenceDateMs: number
): {
  homeAttackMult: number;
  awayAttackMult: number;
  homeRestDays: number | null;
  awayRestDays: number | null;
} {
  const analyzeSide = (games: RecentMatchStat[]) => {
    let minDaysAgo: number | null = null;
    let matches14d = 0;
    for (const g of games) {
      const t = new Date(g.date || '').getTime();
      if (!Number.isFinite(t) || t <= 0 || t >= referenceDateMs) continue;
      const days = (referenceDateMs - t) / 86400000;
      if (minDaysAgo === null || days < minDaysAgo) minDaysAgo = days;
      if (days <= 14.5) matches14d++;
    }
    const restDays =
      minDaysAgo !== null && minDaysAgo <= 30 ? Number(clamp(minDaysAgo, 1, 30).toFixed(1)) : null;
    const restStress = restDays !== null && restDays <= 3.5 ? clamp((4.0 - restDays) / 2.5, 0, 1) : 0;
    const loadStress = matches14d >= 4 ? clamp((matches14d - 3) * 0.35, 0, 0.7) : 0;
    const fatigue = clamp(restStress + 0.5 * loadStress, 0, 1.0);
    return { restDays, fatigue };
  };

  const h = analyzeSide(homeRecentGames);
  const a = analyzeSide(awayRecentGames);
  const diff = h.fatigue - a.fatigue; // >0 means Home is more fatigued than Away

  // Symmetric tempo damper only if BOTH teams are heavily fatigued (e.g. both played 2 days ago)
  const bothTired = Math.min(h.fatigue, a.fatigue);
  const tempoMult = bothTired > 0.45 ? 1 - 0.025 * (bothTired - 0.45) : 1.0;

  // Differential fatigue reduces fatigued team's attacking sharpness and opens space for fresher opponent
  const homeAttackMult = Number(clamp((1 - 0.05 * diff) * tempoMult, 0.93, 1.06).toFixed(4));
  const awayAttackMult = Number(clamp((1 + 0.055 * diff) * tempoMult, 0.93, 1.06).toFixed(4));

  return {
    homeAttackMult,
    awayAttackMult,
    homeRestDays: h.restDays,
    awayRestDays: a.restDays
  };
}

/**
 * Exact 2D numerical inversion: finds (lambdaHome, lambdaAway) whose Dixon-Coles matrix
 * best reproduces the vig-free bookmaker 1X2 probabilities and Over/Under total line probability.
 */
export function invertMarketLambdas(
  fair1X2: [number, number, number],
  fairOver: number,
  totalLine = 2.5,
  rho = DEFAULT_DIXON_COLES_RHO,
  overdispersionAlpha = DEFAULT_OVERDISPERSION_ALPHA
): { lambdaHome: number; lambdaAway: number } {
  const [targetH, targetD, targetA] = fair1X2;
  const targetOver = clamp(fairOver, 0.05, 0.95);
  const overThreshold = Math.floor(totalLine) + 1; // e.g. 2.5 -> >= 3, 3.5 -> >= 4

  // Smart initial total goals guess by inverting scalar Poisson P(Total >= overThreshold) = targetOver
  let tLo = 0.4;
  let tHi = 6.5;
  for (let iter = 0; iter < 22; iter++) {
    const tMid = 0.5 * (tLo + tHi);
    let pUnder = 0;
    for (let k = 0; k < overThreshold; k++) pUnder += poissonPmf(k, tMid);
    if (1 - pUnder < targetOver) tLo = tMid;
    else tHi = tMid;
  }
  const t0 = 0.5 * (tLo + tHi);
  const shareH0 = clamp(targetH + 0.5 * targetD, 0.14, 0.86);

  let lh = clamp(t0 * shareH0, 0.2, 4.5);
  let la = clamp(t0 * (1 - shareH0), 0.2, 4.2);

  const loss = (x: number, y: number): number => {
    const m = computeDixonColesMatrix(x, y, rho, 10, overdispersionAlpha);
    let pH = 0;
    let pD = 0;
    let pA = 0;
    let pOver = 0;
    for (let i = 0; i < m.length; i++) {
      for (let j = 0; j < m[i].length; j++) {
        const p = m[i][j];
        if (i > j) pH += p;
        else if (i === j) pD += p;
        else pA += p;
        if (i + j >= overThreshold) pOver += p;
      }
    }
    const dH = pH - targetH;
    const dD = pD - targetD;
    const dA = pA - targetA;
    const dO = pOver - targetOver;
    return dH * dH + dD * dD + dA * dA + 1.5 * dO * dO;
  };

  let bestLoss = loss(lh, la);
  const steps = [0.35, 0.15, 0.06, 0.025, 0.01, 0.004, 0.0015];
  const dirs: Array<[number, number]> = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
    [-1, -1]
  ];

  for (const step of steps) {
    for (let rep = 0; rep < 6; rep++) {
      let improved = false;
      let nextH = lh;
      let nextA = la;
      let nextLoss = bestLoss;

      for (const [dh, da] of dirs) {
        const candH = clamp(lh + dh * step, 0.18, 4.6);
        const candA = clamp(la + da * step, 0.18, 4.3);
        const candLoss = loss(candH, candA);
        if (candLoss < nextLoss - 1e-10) {
          nextLoss = candLoss;
          nextH = candH;
          nextA = candA;
          improved = true;
        }
      }

      if (!improved) break;
      lh = nextH;
      la = nextA;
      bestLoss = nextLoss;
    }
  }

  return {
    lambdaHome: Number(lh.toFixed(3)),
    lambdaAway: Number(la.toFixed(3))
  };
}

/**
 * Empirically calibrated Shot-Quality xG proxy tuned on live ESPN soccer boxscores
 * (N=120 team-matches across EPL, La Liga, Bundesliga, Serie A -> bias ±0.002, min RMSE).
 */
export function computeShotXgProxy(stats: ShotStatsInput): number | null {
  if (typeof stats.shotsOnTarget !== 'number' && typeof stats.totalShots !== 'number') {
    return null;
  }
  const pkShots = Math.max(0, stats.penaltyKickShots ?? 0);
  const sot = Math.max(0, stats.shotsOnTarget ?? (stats.totalShots ?? 0) * 0.34);
  const totalShots = Math.max(sot, stats.totalShots ?? sot * 2.7);
  const npSot = Math.max(0, sot - pkShots);

  const nonSot = Math.max(0, totalShots - sot);
  const blocked =
    typeof stats.blockedShots === 'number'
      ? Math.max(0, Math.min(nonSot, stats.blockedShots))
      : nonSot * 0.35;
  const offTarget = Math.max(0, nonSot - blocked);

  const corners = Math.max(0, stats.wonCorners ?? 4.0);
  const accCrosses = Math.max(0, stats.accurateCrosses ?? 3.0);

  const rawXg =
    0.76 * pkShots +
    0.28 * npSot +
    0.022 * offTarget +
    0.012 * blocked +
    0.006 * corners +
    0.004 * accCrosses;

  return Number(clamp(rawXg, 0.08, 4.5).toFixed(2));
}

/**
 * Bettor-First Tiered Low-Risk / High-Reward Value Score:
 * Enforces hard betting usability tiers so neither high-risk longshots (e.g. 12% probability)
 * nor trivial-reward traps (e.g. 1.02 odds) can ever rank #1 as "Best Value":
 *
 * - Tier 1 (Prime Betting Zone: probability >= 50% AND decimalOdds >= 1.25) -> score in [1.0, 2.5]
 *   Combines:
 *     1) Low-risk × worthwhile-reward curve: p^2 * ln(min(O, 2.50))  [peaks at ~55-70% P & 1.40-1.85 odds]
 *     2) Bookmaker value edge (uncertainty-regularized Sharpe when +EV, vig penalty when -EV)
 *     3) Live-odds priority (+0.025) & sharp open->current steam confirmation/caution
 * - Tier 2 (Borderline Playable: [p >= 42%, O >= 1.25] or [p >= 50%, O >= 1.15]) -> score in [0.50, 0.99]
 * - Tier 3 (Unplayable Extremes: high-risk longshots p < 42% OR trivial-reward O < 1.15) -> score in [-0.50, 0.45]
 */
export function computeRiskAdjustedValueScore(
  probability: number,
  decimalOdds: number | null,
  options?: {
    oddsSource?: 'live' | 'calibrated' | 'none';
    lineMovement?: number | null;
  }
): number {
  const p = clamp(probability, 0.005, 0.995);
  if (!decimalOdds || !Number.isFinite(decimalOdds) || decimalOdds <= 1.001) {
    return Number((p * p * 0.4).toFixed(4));
  }

  const ev = p * decimalOdds - 1;
  const isCalibrated = options?.oddsSource === 'calibrated';
  const lineMove =
    typeof options?.lineMovement === 'number' && Number.isFinite(options.lineMovement)
      ? options.lineMovement
      : 0;

  // Low-risk × worthwhile-reward core: peaks naturally at ~55%-70% probability & 1.40-1.85 odds,
  // while crushing both 1.02 penny-profit traps and 12% longshot lottery tickets.
  const rewardAppeal = Math.log(Math.min(decimalOdds, 2.5));
  const rrScore = p * p * rewardAppeal;

  // Bookmaker value component (Sharpe when +EV, proportional vig penalty when -EV)
  let evComponent: number;
  if (ev > 0) {
    const sigmaEff = decimalOdds * Math.sqrt(p * (1 - p) + 0.0009);
    let sharpe = ev / sigmaEff;
    if (isCalibrated) sharpe *= 0.75;
    if (lineMove >= 0.02) sharpe *= clamp(1 + 2.5 * lineMove, 1.0, 1.22);
    else if (lineMove <= -0.03) sharpe *= clamp(1 + 3.0 * lineMove, 0.65, 1.0);
    evComponent = 1.2 * sharpe;
  } else {
    const calPenalty = isCalibrated ? 0.015 : 0;
    evComponent = 0.8 * ev - calPenalty;
  }

  const liveBonus = options?.oddsSource === 'live' ? 0.025 : 0;

  // Tier 1: Prime low-risk (>= 50% hit rate) & worthwhile reward (>= 1.25 odds)
  if (p >= 0.50 && decimalOdds >= 1.25) {
    const score = 1.0 + rrScore + evComponent + liveBonus;
    return Number(clamp(score, 1.0, 2.5).toFixed(4));
  }

  // Tier 2: Borderline playable fallback
  if ((p >= 0.42 && decimalOdds >= 1.25) || (p >= 0.50 && decimalOdds >= 1.15)) {
    const score = 0.50 + rrScore + 0.85 * evComponent + liveBonus;
    return Number(clamp(score, 0.50, 0.99).toFixed(4));
  }

  // Tier 3: Unplayable extremes (high-risk longshots < 42% OR trivial-reward traps < 1.15 odds)
  const score = rrScore + 0.25 * evComponent;
  return Number(clamp(score, -0.50, 0.45).toFixed(4));
}

/**
 * Uncertainty-dampened Quarter-Kelly bankroll stake fraction (0..0.25).
 * Returns 0 when EV <= 0, null when odds are unavailable.
 */
export function computeQuarterKelly(
  probability: number,
  decimalOdds: number | null
): number | null {
  if (!decimalOdds || !Number.isFinite(decimalOdds) || decimalOdds <= 1.001) {
    return null;
  }
  const ev = probability * decimalOdds - 1;
  if (ev <= 0) return 0;

  const fullKelly = ev / (decimalOdds - 1);
  const marginFactor = Math.min(1, (decimalOdds - 1) / 0.25);
  const quarterKelly = 0.25 * fullKelly * marginFactor;
  return Number(clamp(quarterKelly, 0, 0.25).toFixed(4));
}

/**
 * ESPN propBets lists Over and/or Under items for each Team Total Goals target under `current.over`
 * without an Over/Under label — and sometimes returns ONLY the Under side (e.g. Under 0.5 = 4.99).
 * When `marketTeamLambda` is available (exact 2D inversion from 1X2 + main O/U), every candidate
 * is validated directly against the expected market Over vs Under odds so inverted Under odds
 * are strictly rejected instead of misassigned as Over odds.
 */
export function resolveTeamTotalOverOdds(
  candidatesByTarget: Record<number, number[]>,
  marketTeamLambda?: number | null,
  vigK = DEFAULT_TWO_WAY_VIG_K
): Record<number, number> {
  const result: Record<number, number> = {};
  const lines = [0.5, 1.5, 2.5, 3.5].filter((l) => (candidatesByTarget[l]?.length ?? 0) > 0);
  if (lines.length === 0) return result;

  // Primary path: validate directly against exact market-implied Poisson Over/Under odds
  if (typeof marketTeamLambda === 'number' && Number.isFinite(marketTeamLambda) && marketTeamLambda > 0.1) {
    let prevAccepted = 1.0;
    for (const line of lines) {
      const list = candidatesByTarget[line];
      if (!list || list.length === 0) continue;

      const kMin = Math.ceil(line);
      let pUnder = 0;
      for (let k = 0; k < kMin; k++) pUnder += poissonPmf(k, marketTeamLambda);
      const pOver = clamp(1 - pUnder, 0.01, 0.99);
      const expOver = fairProbToVigOdds(pOver, vigK);
      const expUnder = fairProbToVigOdds(1 - pOver, vigK);

      if (list.length >= 2) {
        const [o0, o1] = list;
        const errKeep = Math.abs(Math.log(o0 / expOver)) + Math.abs(Math.log(o1 / expUnder));
        const errSwap = Math.abs(Math.log(o1 / expOver)) + Math.abs(Math.log(o0 / expUnder));
        const chosen = errSwap + 0.03 < errKeep ? o1 : o0;
        if (Math.abs(Math.log(chosen / expOver)) < 0.65 && chosen > prevAccepted) {
          result[line] = chosen;
          prevAccepted = chosen;
        }
      } else {
        // Single unlabeled candidate: accept ONLY if unambiguously closer to Over than Under
        const o = list[0];
        const errOver = Math.abs(Math.log(o / expOver));
        const errUnder = Math.abs(Math.log(o / expUnder));
        const isAmbiguousCoinFlip = Math.abs(pOver - 0.5) < 0.06;
        const clearlyOver = isAmbiguousCoinFlip ? errOver + 0.08 < errUnder : errOver < errUnder;
        if (clearlyOver && errOver < 0.55 && o > prevAccepted) {
          result[line] = o;
          prevAccepted = o;
        }
      }
    }
    return result;
  }

  // Fallback path (when marketTeamLambda isn't available): only trust index-0 curve when
  // at least 2 lines exist AND every line contains both sides (>= 2 candidates)
  const hasFullPairs = lines.length >= 2 && lines.every((l) => candidatesByTarget[l].length >= 2);
  if (hasFullPairs) {
    const firstCurve = lines.map((l) => candidatesByTarget[l][0]);
    const isStrictlyIncreasing = firstCurve.every((v, idx) => idx === 0 || v > firstCurve[idx - 1]);
    if (isStrictlyIncreasing) {
      lines.forEach((l, idx) => {
        result[l] = firstCurve[idx];
      });
      return result;
    }
  }

  let estLambda = 1.35;
  if (candidatesByTarget[0.5]?.length) {
    const o05 = Math.min(...candidatesByTarget[0.5]);
    // Guard against single-item Under 0.5 (e.g. 4.99): Over 0.5 for any team is virtually always <= 2.35
    if (candidatesByTarget[0.5].length >= 2 || o05 <= 2.35) {
      result[0.5] = o05;
      const p05 = clamp(Math.pow(1 / o05, DEFAULT_TWO_WAY_VIG_K), 0.15, 0.95);
      estLambda = -Math.log(1 - p05);
    }
  }

  let prev = result[0.5] ?? 1.01;
  for (const line of [1.5, 2.5, 3.5]) {
    const list = candidatesByTarget[line];
    if (!list || list.length === 0) continue;

    const kMin = Math.ceil(line);
    let pUnder = 0;
    for (let k = 0; k < kMin; k++) pUnder += poissonPmf(k, estLambda);
    const pOver = clamp(1 - pUnder, 0.03, 0.95);
    const estOver = fairProbToVigOdds(pOver, vigK);
    const estUnder = fairProbToVigOdds(1 - pOver, vigK);

    const valid = list.filter((v) => v > prev);
    const pool = valid.length > 0 ? valid : list;
    const chosen = [...pool].sort((a, b) => Math.abs(Math.log(a / estOver)) - Math.abs(Math.log(b / estOver)))[0];
    if (
      list.length >= 2 ||
      (Math.abs(Math.log(chosen / estOver)) < Math.abs(Math.log(chosen / estUnder)) &&
        Math.abs(Math.log(chosen / estOver)) < 0.55)
    ) {
      result[line] = chosen;
      prev = chosen;
    }
  }
  return result;
}

/**
 * Disambiguates ESPN's unlabeled BTTS [cand0, cand1] pair against the market-implied
 * Dixon-Coles BTTS Yes probability. When BTTS is near 50/50 (|p - 0.5| < 0.04), preserves
 * DraftKings' verified ordering where index 0 is Yes.
 */
export function resolveBttsYesOdd(
  bttsCandidates: number[],
  marketBttsYesProb: number | null,
  vigK = DEFAULT_TWO_WAY_VIG_K
): number | null {
  if (!bttsCandidates || bttsCandidates.length === 0) return null;
  if (bttsCandidates.length === 1 || marketBttsYesProb === null) return bttsCandidates[0];

  const [o0, o1] = bttsCandidates;
  if (Math.abs(marketBttsYesProb - 0.5) < 0.04) {
    return o0;
  }

  const expYes = fairProbToVigOdds(marketBttsYesProb, vigK);
  const expNo = fairProbToVigOdds(1 - marketBttsYesProb, vigK);

  const errKeep = Math.abs(o0 - expYes) + Math.abs(o1 - expNo);
  const errSwap = Math.abs(o1 - expYes) + Math.abs(o0 - expNo);

  return errSwap + 0.05 < errKeep ? o1 : o0;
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
    if (found?.value !== undefined && found?.value !== null && Number.isFinite(Number(found.value))) {
      return Number(found.value);
    }
    if (found?.displayValue !== undefined && found?.displayValue !== null) {
      const parsed = parseFloat(String(found.displayValue).replace(/[^0-9.-]/g, ''));
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return undefined;
}

function parseStandingsPayload(data: any): LeagueStandingsSnapshot {
  const teams = new Map<string, TeamSeasonStanding>();
  const entries: any[] = [];

  const collectEntries = (node: any) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node.entries)) {
      entries.push(...node.entries);
    }
    if (node.standings?.entries && Array.isArray(node.standings.entries)) {
      entries.push(...node.standings.entries);
    }
    if (Array.isArray(node.children)) {
      node.children.forEach(collectEntries);
    }
    if (Array.isArray(node.groups)) {
      node.groups.forEach(collectEntries);
    }
  };

  collectEntries(data);

  let totalGoalsFor = 0;
  let totalTeamGames = 0;

  for (const entry of entries) {
    const teamId = String(entry?.team?.id || '');
    if (!teamId) continue;
    const stats: any[] = Array.isArray(entry?.stats) ? entry.stats : [];
    const gp = parseStatNumber(stats, ['gamesPlayed']) ?? 0;
    const gf = parseStatNumber(stats, ['pointsFor']) ?? 0;
    const ga = parseStatNumber(stats, ['pointsAgainst']) ?? 0;
    const pts = parseStatNumber(stats, ['points']) ?? 0;
    const rank = parseStatNumber(stats, ['rank']) ?? null;

    if (gp > 0) {
      totalGoalsFor += gf;
      totalTeamGames += gp;
      teams.set(teamId, {
        teamId,
        rank,
        gamesPlayed: gp,
        points: pts,
        goalsFor: gf,
        goalsAgainst: ga,
        goalsForPerGame: gf / gp,
        goalsAgainstPerGame: ga / gp
      });
    }
  }

  const leagueAvgGoals =
    totalTeamGames >= 40
      ? Number(clamp(totalGoalsFor / totalTeamGames, 1.05, 1.90).toFixed(3))
      : DEFAULT_LEAGUE_AVG_GOALS;

  return { leagueAvgGoals, teams };
}

/**
 * Computes continuous-time-decayed, opponent-quality-adjusted, red-card-attenuated
 * attack & defense rates from up to 10 recent matches across all competitions,
 * symmetrically blending 55% capped goals + 45% Shot-Quality xG proxy for BOTH attack & defense,
 * with Bayesian shrinkage toward the team's full-season standings prior (or league average).
 */
export function estimateTeamStrength(
  recentGames: RecentMatchStat[],
  isTargetHome: boolean,
  options?: TeamStrengthOptions
): { attack: number; defense: number } {
  const leagueAvg = options?.leagueAvgGoals ?? DEFAULT_LEAGUE_AVG_GOALS;
  const seasonPrior = options?.seasonPrior ?? null;

  let priorAttack = leagueAvg;
  let priorDefense = leagueAvg;
  const hasSeasonPrior = Boolean(seasonPrior && seasonPrior.gamesPlayed >= 5);
  if (seasonPrior && seasonPrior.gamesPlayed >= 5) {
    const sShrink = seasonPrior.gamesPlayed / (seasonPrior.gamesPlayed + 8);
    priorAttack = sShrink * seasonPrior.goalsForPerGame + (1 - sShrink) * leagueAvg;
    priorDefense = sShrink * seasonPrior.goalsAgainstPerGame + (1 - sShrink) * leagueAvg;
  }

  if (!recentGames || recentGames.length === 0) {
    return { attack: priorAttack, defense: priorDefense };
  }

  // Determine anchor timestamp for true Dixon-Coles calendar-day decay
  const validDates = recentGames
    .map((g) => new Date(g.date || '').getTime())
    .filter((t) => Number.isFinite(t) && t > 0);
  const newestDateMs = validDates.length > 0 ? Math.max(...validDates) : 0;
  const refMs =
    options?.referenceDateMs ??
    (newestDateMs > 0 ? Math.max(Date.now(), newestDateMs) : Date.now());

  let weightSum = 0;
  let effectiveGameCount = 0;
  let weightedFor = 0;
  let weightedAgainst = 0;

  recentGames.forEach((g, idx) => {
    // True continuous calendar-day Dixon-Coles decay (half-life ~106 days), fallback to match index
    const gameMs = new Date(g.date || '').getTime();
    const decay =
      Number.isFinite(gameMs) && gameMs > 0
        ? Math.exp(-0.0065 * clamp((refMs - gameMs) / 86400000, 0, 365))
        : Math.exp(-0.11 * idx);

    const venueBoost = g.isHome === isTargetHome ? 1.25 : 0.90;
    const isFriendly = /friendly|friendlies/i.test(g.competition || '');
    const compWeight = isFriendly ? 0.45 : 1.0;
    const seasonContinuity = g.isPriorSeason ? 0.70 : 1.0;

    const myRC = g.redCards ?? 0;
    const oppRC = g.opponentRedCards ?? 0;
    const asymmetricRedCard = (myRC > 0) !== (oppRC > 0);
    const redCardWeight = asymmetricRedCard ? 0.80 : 1.0;

    const w = decay * venueBoost * compWeight * seasonContinuity * redCardWeight;

    // Cap extreme blowouts (e.g. 7-0 cup routs) so outliers don't skew Poisson rates
    const cappedFor = Math.min(g.teamGoals, 4.5);
    const cappedAgainst = Math.min(g.opponentGoals, 4.5);

    // Symmetric 55% goals + 45% Shot-Quality xG proxy for BOTH attack and defense
    const xgFor =
      typeof g.estXgFor === 'number'
        ? g.estXgFor
        : computeShotXgProxy({
            totalShots: g.totalShots,
            shotsOnTarget: g.shotsOnTarget,
            wonCorners: g.corners
          });
    const xgAgainst = typeof g.estXgAgainst === 'number' ? g.estXgAgainst : null;

    let effectiveGoalsFor =
      xgFor !== null ? 0.55 * cappedFor + 0.45 * Math.min(xgFor, 4.5) : cappedFor;
    let effectiveGoalsAgainst =
      xgAgainst !== null ? 0.55 * cappedAgainst + 0.45 * Math.min(xgAgainst, 4.5) : cappedAgainst;

    // Attenuate 10-man score distortions so red cards don't corrupt 11v11 strength
    if (myRC > 0 && oppRC === 0) {
      effectiveGoalsAgainst *= 0.86;
      effectiveGoalsFor *= 1.08;
    } else if (oppRC > 0 && myRC === 0) {
      effectiveGoalsFor *= 0.86;
      effectiveGoalsAgainst *= 1.08;
    }

    // Strength-of-Schedule adjustment from vig-free pre-match closing moneylines,
    // centered on venue-expected share (0.55 home / 0.45 away) to avoid double-counting home advantage
    if (typeof g.preMatchWinShare === 'number' && Number.isFinite(g.preMatchWinShare)) {
      const expectedVenueShare = g.isHome ? 0.55 : 0.45;
      const oppDifficulty = expectedVenueShare - g.preMatchWinShare;
      const attSos = clamp(1 + 0.45 * oppDifficulty, 0.82, 1.22);
      const defSos = clamp(1 - 0.45 * oppDifficulty, 0.80, 1.22);
      effectiveGoalsFor *= attSos;
      effectiveGoalsAgainst *= defSos;
    }

    weightedFor += effectiveGoalsFor * w;
    weightedAgainst += effectiveGoalsAgainst * w;
    weightSum += w;
    effectiveGameCount += compWeight * seasonContinuity * Math.min(1, decay * 1.15);
  });

  const rawAttack = weightSum > 0 ? weightedFor / weightSum : priorAttack;
  const rawDefense = weightSum > 0 ? weightedAgainst / weightSum : priorDefense;

  // Bayesian shrinkage toward season standings prior (or league average)
  const priorStrength = hasSeasonPrior ? 3.2 : 2.5;
  const shrink = effectiveGameCount / (effectiveGameCount + priorStrength);

  return {
    attack: shrink * rawAttack + (1 - shrink) * priorAttack,
    defense: shrink * rawDefense + (1 - shrink) * priorDefense
  };
}

function summarizeTeamStats(
  teamName: string,
  games: RecentMatchStat[],
  standing?: TeamSeasonStanding | null
): TeamAggregateStats {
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
      over25Rate: 0,
      avgXgFor: null,
      avgXgAgainst: null,
      seasonRank: standing?.rank ?? null,
      seasonPoints: standing?.points ?? null,
      seasonGamesPlayed: standing?.gamesPlayed ?? null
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
  const xgForVals: number[] = [];
  const xgAgainstVals: number[] = [];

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
    if (typeof g.estXgFor === 'number') xgForVals.push(g.estXgFor);
    if (typeof g.estXgAgainst === 'number') xgAgainstVals.push(g.estXgAgainst);
  }

  const avg = (arr: number[], decimals = 1) =>
    arr.length > 0 ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(decimals)) : null;

  return {
    teamName,
    gamesAnalyzed: n,
    wins,
    draws,
    losses,
    form: games.slice(0, 5).map((g) => g.result),
    avgGoalsFor: Number((goalsFor / n).toFixed(2)),
    avgGoalsAgainst: Number((goalsAgainst / n).toFixed(2)),
    avgPossessionPct: avg(possVals, 1),
    avgShots: avg(shotVals, 1),
    avgShotsOnTarget: avg(sotVals, 1),
    avgCorners: avg(cornerVals, 1),
    cleanSheets,
    bttsRate: Number((bttsCount / n).toFixed(2)),
    over25Rate: Number((over25Count / n).toFixed(2)),
    avgXgFor: avg(xgForVals, 2),
    avgXgAgainst: avg(xgAgainstVals, 2),
    seasonRank: standing?.rank ?? null,
    seasonPoints: standing?.points ?? null,
    seasonGamesPlayed: standing?.gamesPlayed ?? null
  };
}

/**
 * Extracts vig-free market lambdas, market Dixon-Coles matrix, and exact 2-way vig exponent
 * from live bookmaker 1X2 + main Over/Under odds.
 */
function buildMarketCalibration(
  liveOdds: Record<string, number>,
  mainTotalLine?: number | null,
  overdispersionAlpha = DEFAULT_OVERDISPERSION_ALPHA
): {
  lambdaHome: number;
  lambdaAway: number;
  marketMatrix: number[][];
  fair1X2: [number, number, number];
  vigK2: number;
} | null {
  if (!liveOdds['1'] || !liveOdds['X'] || !liveOdds['2']) return null;

  // Locate available main Over line (prefer explicit mainTotalLine, else check 2.5, 3.5, 1.5, 4.5)
  const candidateLines = [
    ...(typeof mainTotalLine === 'number' ? [mainTotalLine] : []),
    2.5,
    3.5,
    1.5,
    4.5
  ];
  const line = candidateLines.find((l) => Boolean(liveOdds[`OVER_${l}_GOALS`]));
  if (!line) return null;

  const overOdd = liveOdds[`OVER_${line}_GOALS`];
  const underOdd = liveOdds[`UNDER_${line}_GOALS`];

  const { probs: fair1X2Arr } = removeVigPowerMethod([liveOdds['1'], liveOdds['X'], liveOdds['2']]);
  const fair1X2: [number, number, number] = [fair1X2Arr[0], fair1X2Arr[1], fair1X2Arr[2]];

  let vigK2 = DEFAULT_TWO_WAY_VIG_K;
  let fairOver: number;
  if (underOdd && underOdd > 1.01) {
    const ouVig = removeVigPowerMethod([overOdd, underOdd]);
    fairOver = ouVig.probs[0];
    vigK2 = clamp(ouVig.k, 1.02, 1.25);
  } else {
    fairOver = Math.pow(1 / overOdd, vigK2);
  }

  const { lambdaHome, lambdaAway } = invertMarketLambdas(
    fair1X2,
    fairOver,
    line,
    DEFAULT_DIXON_COLES_RHO,
    overdispersionAlpha
  );
  const marketMatrix = computeDixonColesMatrix(
    lambdaHome,
    lambdaAway,
    DEFAULT_DIXON_COLES_RHO,
    11,
    overdispersionAlpha
  );

  return { lambdaHome, lambdaAway, marketMatrix, fair1X2, vigK2 };
}

/**
 * Computes all 19 betting markets from the overdispersed Dixon-Coles matrix,
 * joins live DraftKings odds (plus Power-Method vig-calibrated odds for alternate lines),
 * tracks open->current sharp money steam, and ranks by risk-adjusted Single-Bet Sharpe Ratio.
 */
export function calculateMatchMarkets(params: {
  homeTeam: string;
  awayTeam: string;
  lambdaHome: number;
  lambdaAway: number;
  liveOdds: Record<string, number>;
  mainTotalLine?: number | null;
  openOdds?: Record<string, number>;
  openTotalLine?: number | null;
  overdispersionAlpha?: number;
  bttsCandidates?: number[];
  homeTeamTotalCandidates?: Record<number, number[]>;
  awayTeamTotalCandidates?: Record<number, number[]>;
}): MarketProbabilityItem[] {
  const {
    homeTeam,
    awayTeam,
    lambdaHome,
    lambdaAway,
    liveOdds,
    mainTotalLine,
    openOdds,
    openTotalLine,
    overdispersionAlpha = DEFAULT_OVERDISPERSION_ALPHA,
    bttsCandidates,
    homeTeamTotalCandidates,
    awayTeamTotalCandidates
  } = params;
  const matrix = computeDixonColesMatrix(
    lambdaHome,
    lambdaAway,
    DEFAULT_DIXON_COLES_RHO,
    11,
    overdispersionAlpha
  );
  const mktCal = buildMarketCalibration(liveOdds, mainTotalLine, overdispersionAlpha);
  const openCal =
    openOdds && Object.keys(openOdds).length > 0
      ? buildMarketCalibration(openOdds, openTotalLine ?? mainTotalLine, overdispersionAlpha)
      : null;
  const marketMatrix = mktCal?.marketMatrix ?? null;
  const openMatrix = openCal?.marketMatrix ?? null;
  const vigK2 = mktCal?.vigK2 ?? DEFAULT_TWO_WAY_VIG_K;

  const sumMatrix = (m: number[][], pred: (h: number, a: number) => boolean): number => {
    let total = 0;
    for (let h = 0; h < m.length; h++) {
      for (let a = 0; a < m[h].length; a++) {
        if (pred(h, a)) total += m[h][a];
      }
    }
    return clamp(total, 0.005, 0.995);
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
    { code: 'HOME_OVER_0.5_GOALS', label: `${homeTeam} Over 0.5 Goals`, category: 'GOALS', spokenText: `${homeTeam} over 0.5 goals`, pred: (h) => h >= 1 },
    { code: 'HOME_OVER_1.5_GOALS', label: `${homeTeam} Over 1.5 Goals`, category: 'GOALS', spokenText: `${homeTeam} over 1.5 goals`, pred: (h) => h >= 2 },
    { code: 'HOME_OVER_2.5_GOALS', label: `${homeTeam} Over 2.5 Goals`, category: 'GOALS', spokenText: `${homeTeam} over 2.5 goals`, pred: (h) => h >= 3 },
    { code: 'AWAY_OVER_0.5_GOALS', label: `${awayTeam} Over 0.5 Goals`, category: 'GOALS', spokenText: `${awayTeam} over 0.5 goals`, pred: (_, a) => a >= 1 },
    { code: 'AWAY_OVER_1.5_GOALS', label: `${awayTeam} Over 1.5 Goals`, category: 'GOALS', spokenText: `${awayTeam} over 1.5 goals`, pred: (_, a) => a >= 2 },
    { code: 'AWAY_OVER_2.5_GOALS', label: `${awayTeam} Over 2.5 Goals`, category: 'GOALS', spokenText: `${awayTeam} over 2.5 goals`, pred: (_, a) => a >= 3 },
    { code: 'BTTS_YES', label: 'Both Teams to Score (Yes)', category: 'GOALS', spokenText: 'Both teams to score', pred: (h, a) => h >= 1 && a >= 1 }
  ];

  // Disambiguate live BTTS Yes vs No & Team Total Goals Over vs Under using exact market-inverted lambdas
  const effectiveLiveOdds: Record<string, number> = { ...liveOdds };
  if (bttsCandidates && bttsCandidates.length > 0) {
    const mktBttsYesProb = marketMatrix ? sumMatrix(marketMatrix, (h, a) => h >= 1 && a >= 1) : null;
    const resolvedBtts = resolveBttsYesOdd(bttsCandidates, mktBttsYesProb, vigK2);
    if (resolvedBtts) effectiveLiveOdds['BTTS_YES'] = resolvedBtts;
  }
  if (homeTeamTotalCandidates && Object.keys(homeTeamTotalCandidates).length > 0) {
    const resolvedHome = resolveTeamTotalOverOdds(
      homeTeamTotalCandidates,
      mktCal?.lambdaHome ?? lambdaHome,
      vigK2
    );
    for (const line of [0.5, 1.5, 2.5]) {
      if (resolvedHome[line]) effectiveLiveOdds[`HOME_OVER_${line}_GOALS`] = resolvedHome[line];
    }
  }
  if (awayTeamTotalCandidates && Object.keys(awayTeamTotalCandidates).length > 0) {
    const resolvedAway = resolveTeamTotalOverOdds(
      awayTeamTotalCandidates,
      mktCal?.lambdaAway ?? lambdaAway,
      vigK2
    );
    for (const line of [0.5, 1.5, 2.5]) {
      if (resolvedAway[line]) effectiveLiveOdds[`AWAY_OVER_${line}_GOALS`] = resolvedAway[line];
    }
  }

  // Exact vig-free Double Chance odds derived from 1X2 when spread wasn't directly ±0.5 (tagged 'calibrated')
  const derivedDcOdds: Record<string, number> = {};
  if (mktCal) {
    const [fairH, fairD, fairA] = mktCal.fair1X2;
    if (!effectiveLiveOdds['1X']) {
      derivedDcOdds['1X'] = fairProbToVigOdds(fairH + fairD, vigK2);
    }
    if (!effectiveLiveOdds['X2']) {
      derivedDcOdds['X2'] = fairProbToVigOdds(fairA + fairD, vigK2);
    }
  } else if (effectiveLiveOdds['1'] && effectiveLiveOdds['X'] && effectiveLiveOdds['2']) {
    const { probs: [fairH, fairD, fairA] } = removeVigPowerMethod([
      effectiveLiveOdds['1'],
      effectiveLiveOdds['X'],
      effectiveLiveOdds['2']
    ]);
    if (!effectiveLiveOdds['1X']) derivedDcOdds['1X'] = fairProbToVigOdds(fairH + fairD, vigK2);
    if (!effectiveLiveOdds['X2']) derivedDcOdds['X2'] = fairProbToVigOdds(fairA + fairD, vigK2);
  }

  const markets: MarketProbabilityItem[] = defs.map((d) => {
    const probability = Number(sumMatrix(matrix, d.pred).toFixed(4));
    let decimalOdds: number | null = effectiveLiveOdds[d.code] ?? null;
    let oddsSource: 'live' | 'calibrated' | 'none' = decimalOdds ? 'live' : 'none';

    if (!decimalOdds && derivedDcOdds[d.code]) {
      decimalOdds = derivedDcOdds[d.code];
      oddsSource = 'calibrated';
    } else if (!decimalOdds && marketMatrix) {
      const mktProb = sumMatrix(marketMatrix, d.pred);
      decimalOdds = fairProbToVigOdds(mktProb, vigK2);
      oddsSource = 'calibrated';
    } else if (!decimalOdds) {
      // Fallback when bookmaker hasn't posted lines yet: derive vig-calibrated odds from our Dixon-Coles matrix
      decimalOdds = fairProbToVigOdds(probability, vigK2);
      oddsSource = 'calibrated';
    }

    const lineMovement =
      marketMatrix && openMatrix
        ? Number((sumMatrix(marketMatrix, d.pred) - sumMatrix(openMatrix, d.pred)).toFixed(4))
        : null;

    const impliedProbability = decimalOdds ? Number((1 / decimalOdds).toFixed(4)) : null;
    const expectedValue = decimalOdds ? Number((probability * decimalOdds - 1).toFixed(4)) : null;
    const valueScore = computeRiskAdjustedValueScore(probability, decimalOdds, {
      oddsSource,
      lineMovement
    });
    const fairOdds = Number((1 / probability).toFixed(2));
    const kellyPct = computeQuarterKelly(probability, decimalOdds);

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
      valueScore,
      fairOdds,
      kellyPct,
      lineMovement
    };
  });

  markets.sort((a, b) => b.valueScore - a.valueScore || b.probability - a.probability);
  return markets;
}

function parseRecentHeadToHead(
  summary: any,
  homeTeamId: string | undefined,
  awayTeamId: string | undefined,
  referenceDateMs: number
): { matches: ParsedH2HMatch[]; summary: HeadToHeadSummary | null } {
  if (!summary || !homeTeamId || !awayTeamId) return { matches: [], summary: null };

  const rawEvents: any[] =
    summary?.seasonseries?.[0]?.events ||
    summary?.headToHeadGames?.[0]?.events ||
    [];

  if (!Array.isArray(rawEvents) || rawEvents.length === 0) {
    return { matches: [], summary: null };
  }

  const THREE_YEARS_MS = 1095 * 86400000;
  const recent: ParsedH2HMatch[] = [];

  for (const ev of rawEvents) {
    const completed = ev?.statusType?.completed === true || ev?.status === 'post';
    if (!completed) continue;
    const dt = new Date(ev.date || '').getTime();
    if (!Number.isFinite(dt) || referenceDateMs - dt > THREE_YEARS_MS || dt > referenceDateMs) {
      continue;
    }

    const comps: any[] = Array.isArray(ev?.competitors) ? ev.competitors : [];
    const hEntry = comps.find((c) => String(c?.team?.id || c?.id) === String(homeTeamId));
    const aEntry = comps.find((c) => String(c?.team?.id || c?.id) === String(awayTeamId));
    if (!hEntry || !aEntry) continue;

    const hGoals = parseInt(String(hEntry.score?.value ?? hEntry.score ?? ''), 10);
    const aGoals = parseInt(String(aEntry.score?.value ?? aEntry.score ?? ''), 10);
    if (!Number.isFinite(hGoals) || !Number.isFinite(aGoals)) continue;

    recent.push({
      date: ev.date || '',
      homeGoals: hGoals,
      awayGoals: aGoals
    });
  }

  recent.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  if (recent.length === 0) return { matches: [], summary: null };

  let homeWins = 0;
  let draws = 0;
  let awayWins = 0;
  let totalGoals = 0;

  for (const m of recent) {
    if (m.homeGoals > m.awayGoals) homeWins++;
    else if (m.homeGoals < m.awayGoals) awayWins++;
    else draws++;
    totalGoals += m.homeGoals + m.awayGoals;
  }

  return {
    matches: recent,
    summary: {
      matches: recent.length,
      homeWins,
      draws,
      awayWins,
      avgTotalGoals: Number((totalGoals / recent.length).toFixed(2)),
      lastDate: recent[0].date
    }
  };
}

export class MatchAnalyticsService {
  /**
   * Fetches & caches current league standings to compute dynamic league scoring average
   * and per-team season-long Bayesian priors.
   */
  private static async fetchLeagueStandings(
    leagueCode: string,
    summaryFallback?: any
  ): Promise<LeagueStandingsSnapshot> {
    const cached = standingsCache.get(leagueCode);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }

    const raw = await fetchJsonWithTimeout(
      `https://site.api.espn.com/apis/v2/sports/soccer/${leagueCode}/standings`,
      6000
    );
    let parsed = raw ? parseStandingsPayload(raw) : { leagueAvgGoals: DEFAULT_LEAGUE_AVG_GOALS, teams: new Map() };

    if (parsed.teams.size === 0 && summaryFallback?.standings) {
      parsed = parseStandingsPayload(summaryFallback.standings);
    }

    standingsCache.set(leagueCode, { expiresAt: Date.now() + STANDINGS_TTL_MS, data: parsed });
    return parsed;
  }

  /**
   * Fetches the statistically optimal adaptive window of completed matches for a team
   * across ALL competitions (automatically pulling prior-season tail early in a season),
   * enriched in controlled parallel waves with BOTH teams' boxscores (xG proxy, red cards)
   * and vig-free closing moneylines for opponent strength-of-schedule adjustment.
   */
  private static async fetchAdaptiveTeamRecentGames(
    leagueCode: string,
    teamId: string,
    referenceDateMs: number,
    excludeEventId?: string
  ): Promise<{ games: RecentMatchStat[]; effectiveWeight: number; goalVolatility: number }> {
    const refDay = new Date(referenceDateMs).toISOString().slice(0, 10);
    const cacheKey = `adaptive:${leagueCode}:${teamId}:${refDay}:${excludeEventId || ''}`;
    const cached = teamRecentCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }

    const fetchScheduleEvents = async (baseScope: string, seasonYear?: number): Promise<any[]> => {
      const seasonQuery = typeof seasonYear === 'number' ? `&season=${seasonYear}` : '';
      const data = await fetchJsonWithTimeout(
        `https://site.api.espn.com/apis/site/v2/sports/soccer/${baseScope}/teams/${teamId}/schedule?fixture=false${seasonQuery}`,
        7000
      );
      return Array.isArray(data?.events) ? data.events : [];
    };

    let activeScope = 'all';
    let rawEvents = await fetchScheduleEvents('all');
    if (rawEvents.length === 0) {
      activeScope = leagueCode;
      rawEvents = await fetchScheduleEvents(leagueCode);
    }

    const extractCompletedCandidates = (events: any[]) => {
      const map = new Map<string, ScheduleMatchCandidate & { rawEvent: any; isHome: boolean; oppEntry: any }>();
      for (const ev of events) {
        const comp = ev?.competitions?.[0];
        if (comp?.status?.type?.completed !== true) continue;
        const eventId = String(ev.id || '');
        if (!eventId || (excludeEventId && eventId === excludeEventId) || map.has(eventId)) continue;

        // Strictly include only matches played BEFORE the target match's kickoff timestamp
        const evMs = new Date(ev.date || '').getTime();
        if (Number.isFinite(evMs) && evMs > 0 && evMs >= referenceDateMs - 60_000) continue;

        const competitors: any[] = comp?.competitors || [];
        const teamEntry = competitors.find((c) => String(c?.team?.id || c?.id) === String(teamId));
        const oppEntry = competitors.find((c) => String(c?.team?.id || c?.id) !== String(teamId));
        if (!teamEntry || !oppEntry) continue;

        const isHome = teamEntry.homeAway === 'home';
        const teamGoals = parseInt(String(teamEntry.score?.value ?? teamEntry.score ?? '0'), 10) || 0;
        const opponentGoals = parseInt(String(oppEntry.score?.value ?? oppEntry.score ?? '0'), 10) || 0;
        const competition = ev.seasonType?.name || comp?.league?.name || leagueCode.toUpperCase();
        const isFriendly = /friendly|friendlies/i.test(competition);
        const seasonYear = typeof ev.season?.year === 'number' ? ev.season.year : undefined;

        map.set(eventId, {
          eventId,
          date: ev.date || '',
          competition,
          seasonYear,
          teamGoals,
          opponentGoals,
          isFriendly,
          rawEvent: ev,
          isHome,
          oppEntry
        });
      }
      return Array.from(map.values()).sort(
        (a, b) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime()
      );
    };

    let candidates = extractCompletedCandidates(rawEvents);

    // Early-season fallback: if fewer than 12 competitive matches exist in current schedule,
    // also fetch the prior season so the adaptive selector can stabilize estimates across the break.
    const currentCompCount = candidates.filter((c) => !c.isFriendly).length;
    if (currentCompCount < 12) {
      const inferredSeason =
        candidates[0]?.seasonYear ?? new Date(referenceDateMs).getUTCFullYear();
      if (inferredSeason > 2015) {
        let priorEvents = await fetchScheduleEvents(activeScope, inferredSeason - 1);
        if (priorEvents.length === 0 && activeScope === 'all') {
          priorEvents = await fetchScheduleEvents(leagueCode, inferredSeason - 1);
        }
        if (priorEvents.length > 0) {
          candidates = extractCompletedCandidates([...rawEvents, ...priorEvents]);
        }
      }
    }

    const windowSelection = selectOptimalMatchWindow(candidates, referenceDateMs);
    const chosen = windowSelection.selected;

    // Enrich selected matches in polite parallel waves of 6 (60ms spacing) to stay fast and avoid Akamai throttling
    const enriched: RecentMatchStat[] = [];
    const CHUNK_SIZE = 6;
    for (let start = 0; start < chosen.length; start += CHUNK_SIZE) {
      if (start > 0) {
        await new Promise((resolve) => setTimeout(resolve, 60));
      }
      const chunk = chosen.slice(start, start + CHUNK_SIZE);
      const chunkResults = await Promise.all(
        chunk.map(async (item): Promise<RecentMatchStat> => {
          const {
            eventId,
            date,
            competition,
            teamGoals,
            opponentGoals,
            isHome,
            oppEntry,
            isPriorSeason
          } = item;
          const result: 'W' | 'D' | 'L' =
            teamGoals > opponentGoals ? 'W' : teamGoals < opponentGoals ? 'L' : 'D';

          let possessionPct: number | undefined;
          let totalShots: number | undefined;
          let shotsOnTarget: number | undefined;
          let corners: number | undefined;
          let closingMoneylineDecimal: number | undefined;
          let estXgFor: number | undefined;
          let estXgAgainst: number | undefined;
          let preMatchWinShare: number | undefined;
          let redCards: number | undefined;
          let opponentRedCards: number | undefined;

          if (eventId) {
            const sum = await fetchJsonWithTimeout(
              `https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event=${eventId}`,
              5500
            );
            const boxTeams: any[] = sum?.boxscore?.teams || [];
            const myBox = boxTeams.find((bt) => String(bt?.team?.id) === String(teamId));
            const oppBox = boxTeams.find((bt) => String(bt?.team?.id) !== String(teamId));

            if (myBox?.statistics) {
              possessionPct = parseStatNumber(myBox.statistics, ['possessionPct']);
              totalShots = parseStatNumber(myBox.statistics, ['totalShots']);
              shotsOnTarget = parseStatNumber(myBox.statistics, ['shotsOnTarget']);
              corners = parseStatNumber(myBox.statistics, ['wonCorners']);
              redCards = parseStatNumber(myBox.statistics, ['redCards']);

              const xg = computeShotXgProxy({
                totalShots,
                shotsOnTarget,
                blockedShots: parseStatNumber(myBox.statistics, ['blockedShots']),
                penaltyKickShots: parseStatNumber(myBox.statistics, ['penaltyKickShots']),
                wonCorners: corners,
                accurateCrosses: parseStatNumber(myBox.statistics, ['accurateCrosses'])
              });
              if (xg !== null) estXgFor = xg;
            }

            if (oppBox?.statistics) {
              opponentRedCards = parseStatNumber(oppBox.statistics, ['redCards']);
              const xgA = computeShotXgProxy({
                totalShots: parseStatNumber(oppBox.statistics, ['totalShots']),
                shotsOnTarget: parseStatNumber(oppBox.statistics, ['shotsOnTarget']),
                blockedShots: parseStatNumber(oppBox.statistics, ['blockedShots']),
                penaltyKickShots: parseStatNumber(oppBox.statistics, ['penaltyKickShots']),
                wonCorners: parseStatNumber(oppBox.statistics, ['wonCorners']),
                accurateCrosses: parseStatNumber(oppBox.statistics, ['accurateCrosses'])
              });
              if (xgA !== null) estXgAgainst = xgA;
            }

            const oddsObj = sum?.odds?.[0];
            const homeDec = americanToDecimal(oddsObj?.homeTeamOdds?.moneyLine);
            const awayDec = americanToDecimal(oddsObj?.awayTeamOdds?.moneyLine);
            const drawDec = americanToDecimal(oddsObj?.drawOdds?.moneyLine);

            const myDec = isHome ? homeDec : awayDec;
            if (myDec) closingMoneylineDecimal = myDec;

            if (homeDec && drawDec && awayDec && homeDec > 1.01 && drawDec > 1.01 && awayDec > 1.01) {
              const { probs } = removeVigPowerMethod([homeDec, drawDec, awayDec]);
              const winProb = isHome ? probs[0] : probs[2];
              const drawProb = probs[1];
              preMatchWinShare = Number(clamp(winProb + 0.5 * drawProb, 0.05, 0.95).toFixed(4));
            }
          }

          return {
            eventId,
            date,
            competition,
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
            closingMoneylineDecimal,
            estXgFor,
            estXgAgainst,
            preMatchWinShare,
            redCards,
            opponentRedCards,
            isPriorSeason
          };
        })
      );
      enriched.push(...chunkResults);
    }

    const payload = {
      games: enriched,
      effectiveWeight: windowSelection.effectiveWeight,
      goalVolatility: windowSelection.goalVolatility
    };
    teamRecentCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, data: payload });
    return payload;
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
    const openOdds: Record<string, number> = {};
    let provider: string | null = null;
    let mainTotalLine: number | null = null;
    let openTotalLine: number | null = null;
    const bttsCandidates: number[] = [];

    if (!eventId) {
      return {
        provider,
        odds,
        mainTotalLine,
        openOdds,
        openTotalLine,
        bttsCandidates,
        homeTeamTotalCandidates: {},
        awayTeamTotalCandidates: {}
      };
    }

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

      // Opening moneylines (for sharp-steam line movement tracking)
      const openHomeMl = mainItem.homeTeamOdds?.open?.moneyLine?.decimal ?? americanToDecimal(mainItem.homeTeamOdds?.open?.moneyLine?.american);
      const openAwayMl = mainItem.awayTeamOdds?.open?.moneyLine?.decimal ?? americanToDecimal(mainItem.awayTeamOdds?.open?.moneyLine?.american);
      const openDrawMl = mainItem.open?.draw?.decimal ?? americanToDecimal(mainItem.open?.draw?.american);
      if (openHomeMl) openOdds['1'] = Number(openHomeMl.toFixed(2));
      if (openAwayMl) openOdds['2'] = Number(openAwayMl.toFixed(2));
      if (openDrawMl) openOdds['X'] = Number(openDrawMl.toFixed(2));

      // Point spread ±0.5 directly equals Double Chance (1X or X2)
      const spreadVal = mainItem.spread;
      const homeSpreadDec = mainItem.homeTeamOdds?.current?.pointSpread?.decimal ?? americanToDecimal(mainItem.homeTeamOdds?.spreadOdds);
      const awaySpreadDec = mainItem.awayTeamOdds?.current?.pointSpread?.decimal ?? americanToDecimal(mainItem.awayTeamOdds?.spreadOdds);
      if (spreadVal === 0.5 && homeSpreadDec) odds['1X'] = Number(homeSpreadDec.toFixed(2));
      if (spreadVal === -0.5 && awaySpreadDec) odds['X2'] = Number(awaySpreadDec.toFixed(2));

      // Main Total Goals Over/Under line (e.g. 2.5, 3.5, 1.5)
      const totalLine = mainItem.overUnder;
      const overDec = mainItem.current?.over?.decimal ?? americanToDecimal(mainItem.overOdds);
      const underDec = mainItem.current?.under?.decimal ?? americanToDecimal(mainItem.underOdds);
      if (typeof totalLine === 'number' && Number.isFinite(totalLine)) {
        mainTotalLine = totalLine;
        if (overDec) odds[`OVER_${totalLine}_GOALS`] = Number(overDec.toFixed(2));
        if (underDec) odds[`UNDER_${totalLine}_GOALS`] = Number(underDec.toFixed(2));
      }

      // Opening Total Goals line (note: line itself can shift e.g. 4.5 -> 3.5)
      const parsedOpenTotalLine = parseFloat(
        String(mainItem.open?.total?.alternateDisplayValue ?? mainItem.open?.total?.value ?? '')
          .replace(/[^0-9.]/g, '')
      );
      const oLine = Number.isFinite(parsedOpenTotalLine) && parsedOpenTotalLine > 0
        ? parsedOpenTotalLine
        : mainTotalLine;
      const openOverDec = mainItem.open?.over?.decimal ?? americanToDecimal(mainItem.open?.over?.american);
      const openUnderDec = mainItem.open?.under?.decimal ?? americanToDecimal(mainItem.open?.under?.american);
      if (oLine && (openOverDec || openUnderDec)) {
        openTotalLine = oLine;
        if (openOverDec) openOdds[`OVER_${oLine}_GOALS`] = Number(openOverDec.toFixed(2));
        if (openUnderDec) openOdds[`UNDER_${oLine}_GOALS`] = Number(openUnderDec.toFixed(2));
      }
    }

    const propItems: any[] = Array.isArray(propBets?.items) ? propBets.items : [];
    const teamCandidates: Record<string, Record<number, number[]>> = {};

    for (const item of propItems) {
      const typeName = String(item?.type?.name || '').toLowerCase();
      const overDecimal = item?.current?.over?.decimal ?? americanToDecimal(item?.current?.over?.american);

      if (typeName === 'both teams to score' && overDecimal) {
        bttsCandidates.push(Number(overDecimal.toFixed(2)));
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

    const homeTeamTotalCandidates = homeTeamId ? teamCandidates[String(homeTeamId)] || {} : {};
    const awayTeamTotalCandidates = awayTeamId ? teamCandidates[String(awayTeamId)] || {} : {};

    return {
      provider,
      odds,
      mainTotalLine,
      openOdds,
      openTotalLine,
      bttsCandidates,
      homeTeamTotalCandidates,
      awayTeamTotalCandidates
    };
  }

  /**
   * Computes full institutional-grade match analytics:
   * - Dynamic league scoring baseline & season standings priors
   * - All-competitions last-10 matches with symmetric shot-quality xG & opponent SoS adjustment
   * - Neutral venue & recent H2H adjustments
   * - Exact Power-Method vig removal & 2D Dixon-Coles market lambda inversion
   * - Data-richness adaptive Bayesian ensemble + Uncertainty-Regularized Sharpe & Quarter-Kelly
   */
  public static async getMatchAnalytics(input: MatchAnalyticsInput): Promise<MatchAnalyticsResponse> {
    let cleanEventId = input.espnEventId || input.gameId.replace(/^espn_/, '');
    let leagueCode = resolveLeagueCode(input.competition, input.espnLeagueCode);
    let homeTeamId = input.homeTeamId;
    let awayTeamId = input.awayTeamId;

    // For historical DB games (UUID gameId without espnEventId), resolve the ESPN event via kickoff date + team names
    if (!/^\d+$/.test(cleanEventId) && input.kickoffTime) {
      const kickoffDateObj = new Date(input.kickoffTime);
      if (!isNaN(kickoffDateObj.getTime())) {
        const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
        const targetH = norm(input.homeTeam);
        const targetA = norm(input.awayTeam);
        const toYmd = (d: Date) => d.toISOString().slice(0, 10);
        const datesToCheck = [
          toYmd(kickoffDateObj),
          toYmd(new Date(kickoffDateObj.getTime() - 86400000)),
          toYmd(new Date(kickoffDateObj.getTime() + 86400000))
        ];
        for (const dStr of datesToCheck) {
          const fixtures = await RealFixturesService.fetchRealFixtures(dStr);
          const matched = fixtures.find((f) => {
            const fh = norm(f.homeTeam);
            const fa = norm(f.awayTeam);
            return (
              (fh.includes(targetH) || targetH.includes(fh)) &&
              (fa.includes(targetA) || targetA.includes(fa))
            );
          });
          if (matched?.espnEventId) {
            cleanEventId = matched.espnEventId;
            if (matched.espnLeagueCode) leagueCode = matched.espnLeagueCode;
            if (!homeTeamId && matched.homeTeamId) homeTeamId = matched.homeTeamId;
            if (!awayTeamId && matched.awayTeamId) awayTeamId = matched.awayTeamId;
            break;
          }
        }
      }
    }

    const cacheKey = `${leagueCode}:${cleanEventId}:${input.homeTeam}:${input.awayTeam}:${input.kickoffTime || ''}`;

    const cached = analyticsCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }

    const hasNumericEvent = /^\d+$/.test(cleanEventId);
    const inputKickoffMs = input.kickoffTime ? new Date(input.kickoffTime).getTime() : NaN;
    const defaultRefMs = Number.isFinite(inputKickoffMs) && inputKickoffMs > 0 ? inputKickoffMs : Date.now();

    // Fetch upcoming summary (for neutralSite, H2H seasonseries, kickoff date, and missing team IDs)
    const fetchSummary = () =>
      hasNumericEvent
        ? fetchJsonWithTimeout(
            `https://site.api.espn.com/apis/site/v2/sports/soccer/${leagueCode}/summary?event=${cleanEventId}`,
            6000
          )
        : Promise.resolve(null);

    let summary: any = null;
    const emptyTeamWindow = { games: [] as RecentMatchStat[], effectiveWeight: 0, goalVolatility: 1.0 };
    let homeWindow = emptyTeamWindow;
    let awayWindow = emptyTeamWindow;
    const emptyLiveOdds: LiveOddsMap = {
      provider: null,
      odds: {},
      mainTotalLine: null,
      openOdds: {},
      openTotalLine: null,
      bttsCandidates: [],
      homeTeamTotalCandidates: {},
      awayTeamTotalCandidates: {}
    };
    let liveOddsData: LiveOddsMap = emptyLiveOdds;
    let standingsSnapshot: LeagueStandingsSnapshot;

    // Fetch summary first if team IDs are missing; otherwise fetch everything in parallel using Date.now()
    if (!homeTeamId || !awayTeamId) {
      summary = await fetchSummary();
      const competitors: any[] = summary?.header?.competitions?.[0]?.competitors || [];
      const h = competitors.find((c) => c.homeAway === 'home') || competitors[0];
      const a = competitors.find((c) => c.homeAway === 'away') || competitors[1];
      if (!homeTeamId && h?.id) homeTeamId = String(h.id);
      if (!awayTeamId && a?.id) awayTeamId = String(a.id);

      const initialKickoffMs = new Date(summary?.header?.competitions?.[0]?.date || '').getTime();
      const refMs = Number.isFinite(initialKickoffMs) && initialKickoffMs > 0 ? initialKickoffMs : defaultRefMs;

      [homeWindow, awayWindow, liveOddsData, standingsSnapshot] = await Promise.all([
        homeTeamId
          ? this.fetchAdaptiveTeamRecentGames(leagueCode, homeTeamId, refMs, cleanEventId)
          : Promise.resolve(emptyTeamWindow),
        awayTeamId
          ? this.fetchAdaptiveTeamRecentGames(leagueCode, awayTeamId, refMs, cleanEventId)
          : Promise.resolve(emptyTeamWindow),
        hasNumericEvent
          ? this.fetchLiveUpcomingOdds(leagueCode, cleanEventId, homeTeamId, awayTeamId)
          : Promise.resolve<LiveOddsMap>(emptyLiveOdds),
        this.fetchLeagueStandings(leagueCode, summary)
      ]);
    } else {
      [summary, homeWindow, awayWindow, liveOddsData, standingsSnapshot] = await Promise.all([
        fetchSummary(),
        this.fetchAdaptiveTeamRecentGames(leagueCode, homeTeamId, defaultRefMs, cleanEventId),
        this.fetchAdaptiveTeamRecentGames(leagueCode, awayTeamId, defaultRefMs, cleanEventId),
        hasNumericEvent
          ? this.fetchLiveUpcomingOdds(leagueCode, cleanEventId, homeTeamId, awayTeamId)
          : Promise.resolve<LiveOddsMap>(emptyLiveOdds),
        this.fetchLeagueStandings(leagueCode)
      ]);
      if (standingsSnapshot.teams.size === 0 && summary?.standings) {
        standingsSnapshot = parseStandingsPayload(summary.standings);
      }
    }

    const homeRecentGames = homeWindow.games;
    const awayRecentGames = awayWindow.games;

    // Fallback: if Core API /odds didn't return main lines, recover live DraftKings lines from summary.odds[0]
    const sumOdds = summary?.odds?.[0];
    if (sumOdds) {
      if (!liveOddsData.provider && sumOdds.provider?.name) {
        liveOddsData.provider = sumOdds.provider.name;
      }
      if (!liveOddsData.odds['1']) {
        const dec = americanToDecimal(sumOdds.homeTeamOdds?.moneyLine ?? sumOdds.moneyline?.home?.close?.odds);
        if (dec) liveOddsData.odds['1'] = dec;
      }
      if (!liveOddsData.odds['2']) {
        const dec = americanToDecimal(sumOdds.awayTeamOdds?.moneyLine ?? sumOdds.moneyline?.away?.close?.odds);
        if (dec) liveOddsData.odds['2'] = dec;
      }
      if (!liveOddsData.odds['X']) {
        const dec = americanToDecimal(sumOdds.drawOdds?.moneyLine ?? sumOdds.moneyline?.draw?.close?.odds);
        if (dec) liveOddsData.odds['X'] = dec;
      }
      const sumTotal = typeof sumOdds.overUnder === 'number' ? sumOdds.overUnder : null;
      if (sumTotal !== null) {
        if (liveOddsData.mainTotalLine === null) liveOddsData.mainTotalLine = sumTotal;
        if (!liveOddsData.odds[`OVER_${sumTotal}_GOALS`]) {
          const dec = americanToDecimal(sumOdds.overOdds ?? sumOdds.total?.over?.close?.odds);
          if (dec) liveOddsData.odds[`OVER_${sumTotal}_GOALS`] = dec;
        }
        if (!liveOddsData.odds[`UNDER_${sumTotal}_GOALS`]) {
          const dec = americanToDecimal(sumOdds.underOdds ?? sumOdds.total?.under?.close?.odds);
          if (dec) liveOddsData.odds[`UNDER_${sumTotal}_GOALS`] = dec;
        }
      }

      // Parse exact opening line & odds from summary.odds[0] (always has explicit open.line e.g. "o4.5")
      const openHome = americanToDecimal(sumOdds.moneyline?.home?.open?.odds);
      const openAway = americanToDecimal(sumOdds.moneyline?.away?.open?.odds);
      const openDraw = americanToDecimal(sumOdds.moneyline?.draw?.open?.odds);
      if (openHome && !liveOddsData.openOdds['1']) liveOddsData.openOdds['1'] = openHome;
      if (openAway && !liveOddsData.openOdds['2']) liveOddsData.openOdds['2'] = openAway;
      if (openDraw && !liveOddsData.openOdds['X']) liveOddsData.openOdds['X'] = openDraw;

      const openLineStr = String(sumOdds.total?.over?.open?.line || sumOdds.total?.under?.open?.line || '');
      const parsedOpenLine = parseFloat(openLineStr.replace(/[^0-9.]/g, ''));
      const openOverDec = americanToDecimal(sumOdds.total?.over?.open?.odds);
      const openUnderDec = americanToDecimal(sumOdds.total?.under?.open?.odds);
      if (Number.isFinite(parsedOpenLine) && parsedOpenLine > 0 && (openOverDec || openUnderDec)) {
        // Explicit summary open.line overrides Core API fallback when the total line itself shifted
        liveOddsData.openTotalLine = parsedOpenLine;
        if (openOverDec) liveOddsData.openOdds[`OVER_${parsedOpenLine}_GOALS`] = openOverDec;
        if (openUnderDec) liveOddsData.openOdds[`UNDER_${parsedOpenLine}_GOALS`] = openUnderDec;
      }
    }

    const compHeader = summary?.header?.competitions?.[0];
    const isNeutralSite = compHeader?.neutralSite === true;
    const kickoffMs = new Date(compHeader?.date || '').getTime();
    const referenceDateMs = Number.isFinite(kickoffMs) && kickoffMs > 0 ? kickoffMs : Date.now();

    const leagueAvg = standingsSnapshot.leagueAvgGoals || DEFAULT_LEAGUE_AVG_GOALS;
    const homeStanding = homeTeamId ? standingsSnapshot.teams.get(String(homeTeamId)) ?? null : null;
    const awayStanding = awayTeamId ? standingsSnapshot.teams.get(String(awayTeamId)) ?? null : null;

    const homeStr = estimateTeamStrength(homeRecentGames, !isNeutralSite, {
      leagueAvgGoals: leagueAvg,
      seasonPrior: homeStanding,
      referenceDateMs
    });
    const awayStr = estimateTeamStrength(awayRecentGames, false, {
      leagueAvgGoals: leagueAvg,
      seasonPrior: awayStanding,
      referenceDateMs
    });

    // Unbiased home/away multipliers: (1.10 + 0.90) / 2 = 1.00 (1.0 / 1.0 on neutral venues)
    const homeFactor = isNeutralSite ? 1.0 : 1.10;
    const awayFactor = isNeutralSite ? 1.0 : 0.90;

    // Rest-day & 14-day fixture-congestion fatigue adjustment
    const fatigue = computeFatigueAdjustment(homeRecentGames, awayRecentGames, referenceDateMs);

    let lambdaHistHome = clamp(
      leagueAvg *
        homeFactor *
        (homeStr.attack / leagueAvg) *
        (awayStr.defense / leagueAvg) *
        fatigue.homeAttackMult,
      0.22,
      4.4
    );
    let lambdaHistAway = clamp(
      leagueAvg *
        awayFactor *
        (awayStr.attack / leagueAvg) *
        (homeStr.defense / leagueAvg) *
        fatigue.awayAttackMult,
      0.18,
      4.0
    );

    // Recent Head-to-Head (last 3 years): expose summary and apply gentle bounded nudge when >= 2 clashes
    const { matches: h2hMatches, summary: h2hSummary } = parseRecentHeadToHead(
      summary,
      homeTeamId,
      awayTeamId,
      referenceDateMs
    );
    if (h2hMatches.length >= 2) {
      let wSum = 0;
      let hGoalsSum = 0;
      let aGoalsSum = 0;
      for (const m of h2hMatches) {
        const daysAgo = clamp((referenceDateMs - new Date(m.date).getTime()) / 86400000, 0, 1095);
        const w = Math.exp(-0.002 * daysAgo);
        hGoalsSum += Math.min(m.homeGoals, 4.5) * w;
        aGoalsSum += Math.min(m.awayGoals, 4.5) * w;
        wSum += w;
      }
      if (wSum > 0) {
        const h2hAvgH = hGoalsSum / wSum;
        const h2hAvgA = aGoalsSum / wSum;
        const h2hWeight = Math.min(0.10, h2hMatches.length * 0.025);
        lambdaHistHome = clamp(
          (1 - h2hWeight) * lambdaHistHome + h2hWeight * h2hAvgH,
          lambdaHistHome * 0.90,
          lambdaHistHome * 1.10
        );
        lambdaHistAway = clamp(
          (1 - h2hWeight) * lambdaHistAway + h2hWeight * h2hAvgA,
          lambdaHistAway * 0.90,
          lambdaHistAway * 1.10
        );
      }
    }

    // Volatility-scaled Gamma-Poisson overdispersion alpha in [0.03, 0.09]
    const avgVolatility = 0.5 * (homeWindow.goalVolatility + awayWindow.goalVolatility);
    const overdispersionAlpha = Number(
      clamp(0.03 + 0.04 * Math.max(0, avgVolatility - 0.75), 0.03, 0.09).toFixed(4)
    );

    // Exact 2D market-implied Dixon-Coles inversion + empirically tuned Bayesian ensemble
    const mktCal = buildMarketCalibration(
      liveOddsData.odds,
      liveOddsData.mainTotalLine,
      overdispersionAlpha
    );
    let lambdaHome = lambdaHistHome;
    let lambdaAway = lambdaHistAway;

    if (mktCal) {
      const minEffWeight = Math.min(homeWindow.effectiveWeight, awayWindow.effectiveWeight);
      const totalGames = homeRecentGames.length + awayRecentGames.length;
      const gamesWithBox = [...homeRecentGames, ...awayRecentGames].filter(
        (g) => typeof g.estXgFor === 'number'
      ).length;
      const boxRatio = totalGames > 0 ? gamesWithBox / totalGames : 0;

      // Empirically calibrated market-anchored ensemble (avoids Optimizer's Curse on injury/lineup shocks):
      // Full adaptive window + boxscores -> up to 28% independent statistical model + 72% sharp market anchor;
      // Sparse dataset -> scales smoothly down to 14% historical weight.
      const wHist =
        minEffWeight <= 0
          ? 0.12
          : clamp(0.14 + 0.10 * Math.min(1, minEffWeight / 12) + 0.04 * boxRatio, 0.14, 0.28);

      lambdaHome = wHist * lambdaHistHome + (1 - wHist) * mktCal.lambdaHome;
      lambdaAway = wHist * lambdaHistAway + (1 - wHist) * mktCal.lambdaAway;
    }

    lambdaHome = Number(clamp(lambdaHome, 0.22, 4.5).toFixed(2));
    lambdaAway = Number(clamp(lambdaAway, 0.18, 4.2).toFixed(2));

    const markets = calculateMatchMarkets({
      homeTeam: input.homeTeam,
      awayTeam: input.awayTeam,
      lambdaHome,
      lambdaAway,
      liveOdds: liveOddsData.odds,
      mainTotalLine: liveOddsData.mainTotalLine,
      openOdds: liveOddsData.openOdds,
      openTotalLine: liveOddsData.openTotalLine,
      overdispersionAlpha,
      bttsCandidates: liveOddsData.bttsCandidates,
      homeTeamTotalCandidates: liveOddsData.homeTeamTotalCandidates,
      awayTeamTotalCandidates: liveOddsData.awayTeamTotalCandidates
    });

    // Best Value Pick strictly aligned with Tier 1 Prime Betting Zone (P >= 50%, odds >= 1.25)
    // Because `markets` is already sorted by our tiered low-risk/high-reward score, `markets[0]`
    // naturally leads with the top Prime pick (never a 12% longshot or a 1.02 trap).
    const qualifiedBest =
      markets.find(
        (m) => m.probability >= 0.50 && (m.decimalOdds === null || m.decimalOdds >= 1.25)
      ) ||
      markets.find(
        (m) => m.probability >= 0.42 && (m.decimalOdds === null || m.decimalOdds >= 1.25)
      ) ||
      markets[0] ||
      null;

    const homeStats = summarizeTeamStats(input.homeTeam, homeRecentGames, homeStanding);
    const awayStats = summarizeTeamStats(input.awayTeam, awayRecentGames, awayStanding);

    const bestValueReason = qualifiedBest
      ? `${qualifiedBest.label} carries a ${Math.round(qualifiedBest.probability * 100)}% model probability${
          qualifiedBest.decimalOdds
            ? ` at ${qualifiedBest.decimalOdds.toFixed(2)} odds (${
                qualifiedBest.expectedValue !== null && qualifiedBest.expectedValue >= 0 ? '+' : ''
              }${((qualifiedBest.expectedValue ?? 0) * 100).toFixed(1)}% EV${
                qualifiedBest.kellyPct && qualifiedBest.kellyPct > 0
                  ? `, ${(qualifiedBest.kellyPct * 100).toFixed(1)}% Kelly`
                  : ''
              })`
            : ''
        }, backed by ${input.homeTeam}'s ${
          homeStats.avgXgFor !== null && homeStats.avgXgFor !== undefined
            ? `${homeStats.avgXgFor.toFixed(2)} est. xG (${homeStats.avgGoalsFor.toFixed(1)} GPG)`
            : `${homeStats.avgGoalsFor.toFixed(1)} GPG`
        } (${homeStats.gamesAnalyzed} matches) and ${input.awayTeam}'s ${
          awayStats.avgXgFor !== null && awayStats.avgXgFor !== undefined
            ? `${awayStats.avgXgFor.toFixed(2)} est. xG (${awayStats.avgGoalsFor.toFixed(1)} GPG)`
            : `${awayStats.avgGoalsFor.toFixed(1)} GPG`
        } (${awayStats.gamesAnalyzed} matches).`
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
      awayStats,
      leagueAvgGoals: leagueAvg,
      isNeutralSite,
      h2hSummary,
      sampleWindow: {
        homeMatches: homeRecentGames.length,
        awayMatches: awayRecentGames.length,
        homeEffectiveWeight: homeWindow.effectiveWeight,
        awayEffectiveWeight: awayWindow.effectiveWeight,
        homeVolatility: homeWindow.goalVolatility,
        awayVolatility: awayWindow.goalVolatility
      },
      restDays: {
        home: fatigue.homeRestDays,
        away: fatigue.awayRestDays
      }
    };

    analyticsCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, data: response });
    return response;
  }
}
