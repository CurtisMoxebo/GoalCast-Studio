import test from 'node:test';
import assert from 'node:assert/strict';
import {
  americanToDecimal,
  computeDixonColesMatrix,
  calculateMatchMarkets,
  estimateTeamStrength,
  resolveTeamTotalOverOdds,
  resolveBttsYesOdd,
  removeVigPowerMethod,
  fairProbToVigOdds,
  invertMarketLambdas,
  computeShotXgProxy,
  computeRiskAdjustedValueScore,
  computeQuarterKelly,
  selectOptimalMatchWindow
} from '../services/analytics/matchAnalyticsService';

test('MatchAnalytics: americanToDecimal converts positive and negative American odds', () => {
  assert.equal(americanToDecimal(150), 2.5);
  assert.equal(americanToDecimal(-200), 1.5);
  assert.equal(americanToDecimal('+215'), 3.15);
  assert.equal(americanToDecimal('-135'), 1.74);
  assert.equal(americanToDecimal(null), null);
});

test('MatchAnalytics: Dixon-Coles matrix sums to 1.0 across normal and extreme lambdas', () => {
  for (const [lh, la] of [
    [1.8, 1.1],
    [3.8, 0.4],
    [0.5, 0.5],
    [4.6, 3.2]
  ]) {
    const m = computeDixonColesMatrix(lh, la);
    let sum = 0;
    for (const row of m) {
      for (const p of row) {
        assert.ok(p >= 0 && p <= 1);
        sum += p;
      }
    }
    assert.ok(Math.abs(sum - 1) < 1e-6);
  }
});

test('MatchAnalytics: removeVigPowerMethod strips margin and models favorite-longshot bias', () => {
  // 3-way 1X2 market with ~6.4% overround
  const { probs, k } = removeVigPowerMethod([1.45, 4.5, 6.5]);
  const sum = probs.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9);
  assert.ok(k > 1.0);

  // Under Power Method, longshot loses proportionally MORE implied prob than heavy favorite
  const rawFav = 1 / 1.45;
  const rawDog = 1 / 6.5;
  const favHaircutPct = (rawFav - probs[0]) / rawFav;
  const dogHaircutPct = (rawDog - probs[2]) / rawDog;
  assert.ok(dogHaircutPct > favHaircutPct);

  // Round-trip via fairProbToVigOdds returns original odds within rounding tolerance
  assert.ok(Math.abs(fairProbToVigOdds(probs[0], k) - 1.45) <= 0.02);
  assert.ok(Math.abs(fairProbToVigOdds(probs[2], k) - 6.5) <= 0.05);
});

test('MatchAnalytics: invertMarketLambdas accurately recovers Dixon-Coles rates on 2.5 and 3.5 lines', () => {
  for (const [trueH, trueA, line] of [
    [1.85, 1.05, 2.5],
    [2.45, 1.35, 3.5],
    [1.10, 0.95, 2.5]
  ]) {
    const mat = computeDixonColesMatrix(trueH, trueA);
    let pH = 0;
    let pD = 0;
    let pA = 0;
    let pOver = 0;
    const threshold = Math.floor(line) + 1;
    for (let h = 0; h < mat.length; h++) {
      for (let a = 0; a < mat[h].length; a++) {
        if (h > a) pH += mat[h][a];
        else if (h === a) pD += mat[h][a];
        else pA += mat[h][a];
        if (h + a >= threshold) pOver += mat[h][a];
      }
    }

    const inv = invertMarketLambdas([pH, pD, pA], pOver, line);
    assert.ok(Math.abs(inv.lambdaHome - trueH) < 0.02, `Home lambda diff too large: ${inv.lambdaHome} vs ${trueH}`);
    assert.ok(Math.abs(inv.lambdaAway - trueA) < 0.02, `Away lambda diff too large: ${inv.lambdaAway} vs ${trueA}`);
  }
});

test('MatchAnalytics: computeShotXgProxy stays calibrated across average, dominant, and penalty games', () => {
  // League-average EPL match stats -> ~1.35 - 1.48 xG
  const avgXg = computeShotXgProxy({
    totalShots: 12.5,
    shotsOnTarget: 4.3,
    blockedShots: 3.3,
    penaltyKickShots: 0.13,
    wonCorners: 5.2,
    accurateCrosses: 4.2
  });
  assert.ok(avgXg !== null && avgXg >= 1.25 && avgXg <= 1.55);

  // Adding a penalty kick boosts xG by ~0.53 (0.76 - 0.23)
  const noPk = computeShotXgProxy({ totalShots: 10, shotsOnTarget: 4, blockedShots: 2, penaltyKickShots: 0 });
  const withPk = computeShotXgProxy({ totalShots: 10, shotsOnTarget: 4, blockedShots: 2, penaltyKickShots: 1 });
  assert.ok(noPk !== null && withPk !== null && withPk - noPk > 0.45);

  // Missing shot stats returns null
  assert.equal(computeShotXgProxy({ wonCorners: 5 }), null);
});

test('MatchAnalytics: estimateTeamStrength adjusts for SoS, opponent xG, red cards, and season prior', () => {
  const baseGame = {
    eventId: '1',
    date: '2026-12-01',
    competition: 'EPL',
    isHome: true,
    opponent: 'Opp',
    teamGoals: 2,
    opponentGoals: 1,
    result: 'W' as const,
    estXgFor: 1.8,
    estXgAgainst: 0.9
  };

  // Scoring 2 vs tough favorite (low preMatchWinShare=0.22) yields higher attack than vs weak side (0.82)
  const vsTough = estimateTeamStrength([{ ...baseGame, preMatchWinShare: 0.22 }], true);
  const vsWeak = estimateTeamStrength([{ ...baseGame, preMatchWinShare: 0.82 }], true);
  assert.ok(vsTough.attack > vsWeak.attack);
  assert.ok(vsTough.defense < vsWeak.defense);

  // Lucky 1-0 win conceding 2.8 xGA has worse defense than dominant 1-0 win conceding 0.3 xGA
  const lucky = estimateTeamStrength([{ ...baseGame, teamGoals: 1, opponentGoals: 0, estXgAgainst: 2.8 }], true);
  const solid = estimateTeamStrength([{ ...baseGame, teamGoals: 1, opponentGoals: 0, estXgAgainst: 0.3 }], true);
  assert.ok(lucky.defense > solid.defense);

  // Conceding 3 while down to 10 men hurts defense less than conceding 3 at 11v11
  const tenMen = estimateTeamStrength([{ ...baseGame, teamGoals: 0, opponentGoals: 3, result: 'L', redCards: 1 }], true);
  const fullTeam = estimateTeamStrength([{ ...baseGame, teamGoals: 0, opponentGoals: 3, result: 'L', redCards: 0 }], true);
  assert.ok(tenMen.defense < fullTeam.defense);

  // Season standings prior pulls empty/sparse recent history toward full-season strength
  const withElitePrior = estimateTeamStrength([], true, {
    leagueAvgGoals: 1.4,
    seasonPrior: { gamesPlayed: 20, goalsForPerGame: 2.3, goalsAgainstPerGame: 0.8 }
  });
  assert.ok(withElitePrior.attack > 1.9);
  assert.ok(withElitePrior.defense < 1.1);
});

test('MatchAnalytics: risk-adjusted Sharpe value score ranks safe +EV over longshots, traps, and -EV', () => {
  const safePosEv = computeRiskAdjustedValueScore(0.72, 1.48); // +6.56% EV, high hit rate
  const medPosEv = computeRiskAdjustedValueScore(0.45, 2.40); // +8.0% EV, riskier
  const longshotPosEv = computeRiskAdjustedValueScore(0.25, 4.40); // +10.0% EV, very risky
  const trap103PosEv = computeRiskAdjustedValueScore(0.98, 1.03); // +0.94% EV, 1.03 noise trap
  const safeNegEv = computeRiskAdjustedValueScore(0.72, 1.35); // -2.8% EV, safe
  const longshotNegEv = computeRiskAdjustedValueScore(0.22, 4.45); // -2.1% EV, risky
  const trap103NegEv = computeRiskAdjustedValueScore(0.96, 1.03); // -1.1% EV, 1.03 trap

  assert.ok(safePosEv > 0 && medPosEv > 0 && longshotPosEv > 0);
  assert.ok(safeNegEv <= 0 && longshotNegEv <= 0 && trap103NegEv <= 0);

  // Safe +EV beats riskier higher-raw-EV bets AND beats 1.03 trap
  assert.ok(safePosEv > medPosEv);
  assert.ok(medPosEv > longshotPosEv);
  assert.ok(safePosEv > trap103PosEv);

  // Every +EV beats every -EV
  assert.ok(longshotPosEv > safeNegEv);

  // Under -EV, risk preference does NOT invert (safe pick beats risky longshot and 1.03 trap)
  assert.ok(safeNegEv > longshotNegEv);
  assert.ok(safeNegEv > trap103NegEv);

  // Quarter-Kelly sanity
  assert.ok((computeQuarterKelly(0.72, 1.48) ?? 0) > (computeQuarterKelly(0.45, 2.40) ?? 0));
  assert.equal(computeQuarterKelly(0.72, 1.35), 0);
});

test('MatchAnalytics: calculateMatchMarkets returns all 19 sorted markets with fairOdds and kellyPct', () => {
  const markets = calculateMatchMarkets({
    homeTeam: 'Arsenal',
    awayTeam: 'Chelsea',
    lambdaHome: 2.1,
    lambdaAway: 1.0,
    liveOdds: {
      '1': 2.2,
      'X': 3.6,
      '2': 3.5,
      'OVER_2.5_GOALS': 1.75,
      'UNDER_2.5_GOALS': 2.05,
      'BTTS_YES': 1.80,
      'HOME_OVER_0.5_GOALS': 1.15
    }
  });

  assert.equal(markets.length, 19);
  for (let i = 1; i < markets.length; i++) {
    assert.ok(markets[i - 1].valueScore >= markets[i].valueScore);
  }
  const homeWin = markets.find((m) => m.code === '1')!;
  assert.ok(homeWin.probability > 0.55);
  assert.equal(homeWin.decimalOdds, 2.2);
  assert.ok((homeWin.expectedValue ?? 0) > 0.2);
  assert.ok((homeWin.kellyPct ?? 0) > 0.03);
  assert.ok((homeWin.fairOdds ?? 99) < 2.0);
});

test('MatchAnalytics: resolveTeamTotalOverOdds and resolveBttsYesOdd accurately disambiguate ESPN propBets', () => {
  const closeTeam = resolveTeamTotalOverOdds({
    0.5: [1.15, 4.53],
    1.5: [1.83, 1.84],
    2.5: [3.68, 1.22],
    3.5: [7.9, 1.04]
  });
  assert.equal(closeTeam[0.5], 1.15);
  assert.equal(closeTeam[1.5], 1.83);
  assert.equal(closeTeam[2.5], 3.68);

  const underdog = resolveTeamTotalOverOdds({
    0.5: [3.13, 1.3],
    1.5: [1.46, 2.46],
    2.5: [1.09, 5.71]
  });
  assert.equal(underdog[0.5], 1.3);
  assert.equal(underdog[1.5], 2.46);
  assert.equal(underdog[2.5], 5.71);

  // Market says BTTS Yes is very likely (~65% -> ~1.48 vs No ~2.65); even if ESPN flipped [2.65, 1.48], picks 1.48
  assert.equal(resolveBttsYesOdd([2.65, 1.48], 0.65), 1.48);
  assert.equal(resolveBttsYesOdd([1.48, 2.65], 0.65), 1.48);
  // Near 50/50 preserves DraftKings default index 0
  assert.equal(resolveBttsYesOdd([1.88, 1.92], 0.51), 1.88);

  // Single-sided ESPN propBets where ESPN only returns Under 0.5 (4.99) or Under 1.5 (1.20)
  // MUST be rejected when validated against marketTeamLambda instead of misassigned as Over
  const shakhtarBug = resolveTeamTotalOverOdds({ 0.5: [4.99], 1.5: [1.70] }, 1.75);
  assert.equal(shakhtarBug[0.5], undefined);

  const slovanBug = resolveTeamTotalOverOdds({ 1.5: [1.20], 2.5: [9.90] }, 0.72);
  assert.equal(slovanBug[1.5], undefined);
});

test('MatchAnalytics: calculateMatchMarkets never returns null odds even when live bookmaker odds are empty', () => {
  const markets = calculateMatchMarkets({
    homeTeam: 'Team A',
    awayTeam: 'Team B',
    lambdaHome: 1.6,
    lambdaAway: 1.1,
    liveOdds: {}
  });
  assert.equal(markets.length, 19);
  for (const m of markets) {
    assert.ok(m.decimalOdds !== null && m.decimalOdds > 1.0, `Expected non-null odd for ${m.code}`);
    assert.equal(m.oddsSource, 'calibrated');
  }
});

test('MatchAnalytics: selectOptimalMatchWindow adapts sample size to goal volatility, friendlies, and season boundaries', () => {
  const refMs = new Date('2026-12-15T12:00:00Z').getTime();
  const makeDate = (daysAgo: number) => new Date(refMs - daysAgo * 86400000).toISOString();

  // 1. Steady low-variance team vs chaotic high-variance team (24 matches over 120 days)
  const steadyCandidates = Array.from({ length: 24 }, (_, i) => ({
    eventId: `s_${i}`,
    date: makeDate((i + 1) * 5),
    competition: 'Premier League',
    seasonYear: 2026,
    teamGoals: i % 2 === 0 ? 1 : 2,
    opponentGoals: i % 3 === 0 ? 1 : 0,
    isFriendly: false
  }));
  const chaoticCandidates = Array.from({ length: 24 }, (_, i) => ({
    eventId: `c_${i}`,
    date: makeDate((i + 1) * 5),
    competition: 'Premier League',
    seasonYear: 2026,
    teamGoals: [5, 0, 4, 1, 0, 5, 3, 0, 4, 1, 5, 0][i % 12],
    opponentGoals: [0, 4, 3, 0, 5, 2, 0, 4, 1, 5, 2, 0][i % 12],
    isFriendly: false
  }));

  const steadyWin = selectOptimalMatchWindow(steadyCandidates, refMs);
  const chaoticWin = selectOptimalMatchWindow(chaoticCandidates, refMs);
  assert.ok(steadyWin.selected.length >= 12 && steadyWin.selected.length <= 17);
  assert.ok(chaoticWin.selected.length > steadyWin.selected.length);
  assert.ok(chaoticWin.selected.length <= 22);

  // 2. Stale pre-season friendlies (> 45 days old) are skipped when competitive games exist
  const withFriendlies = [
    ...steadyCandidates.slice(0, 14),
    {
      eventId: 'fr_1',
      date: makeDate(95),
      competition: 'Club Friendly',
      seasonYear: 2026,
      teamGoals: 6,
      opponentGoals: 0,
      isFriendly: true
    }
  ];
  const friendRes = selectOptimalMatchWindow(withFriendlies, refMs);
  assert.ok(!friendRes.selected.some((g) => g.eventId === 'fr_1'));

  // 3. Mid-season (14 current-season games) stops cleanly at summer season boundary
  const midSeasonWithPrior = [
    ...steadyCandidates.slice(0, 14),
    {
      eventId: 'prior_1',
      date: makeDate(190),
      competition: 'Premier League',
      seasonYear: 2025,
      teamGoals: 2,
      opponentGoals: 2,
      isFriendly: false
    }
  ];
  const midRes = selectOptimalMatchWindow(midSeasonWithPrior, refMs);
  assert.equal(midRes.crossedSeasonBoundary, false);
  assert.ok(!midRes.selected.some((g) => g.eventId === 'prior_1'));

  // 4. Early season (only 4 current-season games) reaches across boundary & marks prior-season games
  const earlySeason = [
    ...steadyCandidates.slice(0, 4),
    ...Array.from({ length: 12 }, (_, i) => ({
      eventId: `prev_${i}`,
      date: makeDate(95 + i * 6),
      competition: 'Premier League',
      seasonYear: 2025,
      teamGoals: 1,
      opponentGoals: 1,
      isFriendly: false
    }))
  ];
  const earlyRes = selectOptimalMatchWindow(earlySeason, refMs);
  assert.equal(earlyRes.crossedSeasonBoundary, true);
  assert.ok(earlyRes.selected.length >= 10);
  assert.equal(earlyRes.selected[0].isPriorSeason, false);
  assert.equal(earlyRes.selected[earlyRes.selected.length - 1].isPriorSeason, true);
});
