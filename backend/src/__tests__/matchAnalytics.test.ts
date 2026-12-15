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
  selectOptimalMatchWindow,
  computeFatigueAdjustment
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

test('MatchAnalytics: tiered low-risk/high-reward value score rejects 12% longshots and 1.02 traps', () => {
  const primePosEv = computeRiskAdjustedValueScore(0.66, 1.62, { oddsSource: 'live' }); // +6.9% EV, sweet spot
  const primeSaferPosEv = computeRiskAdjustedValueScore(0.68, 1.55, { oddsSource: 'live' }); // +5.4% EV, safer
  const primeRiskierPosEv = computeRiskAdjustedValueScore(0.52, 2.04, { oddsSource: 'live' }); // +6.1% EV, riskier
  const primeFairNegEv = computeRiskAdjustedValueScore(0.62, 1.56, { oddsSource: 'live' }); // -3.3% EV, prime playable
  const longshot12Pct = computeRiskAdjustedValueScore(0.12, 12.0, { oddsSource: 'live' }); // +44% EV but 12% lottery!
  const trap102PosEv = computeRiskAdjustedValueScore(0.99, 1.02, { oddsSource: 'live' }); // +1.0% EV but 1.02 trap!
  const trap102NegEv = computeRiskAdjustedValueScore(0.96, 1.02, { oddsSource: 'live' }); // -2.1% EV, 1.02 trap!

  // Every Prime Tier-1 pick (>= 50% P, >= 1.25 odds) strictly beats 12% longshots AND 1.02 traps
  assert.ok(primePosEv >= 1.0 && primeFairNegEv >= 1.0);
  assert.ok(longshot12Pct < 0.5 && trap102PosEv < 0.5 && trap102NegEv < 0.5);
  assert.ok(primeFairNegEv > longshot12Pct);
  assert.ok(primeFairNegEv > trap102PosEv);
  assert.ok(primeFairNegEv > trap102NegEv);

  // Inside Tier 1: +EV prime beats -EV prime, and safer +EV (68% @ 1.55) beats riskier +EV (52% @ 2.04)
  assert.ok(primePosEv > primeFairNegEv);
  assert.ok(primeSaferPosEv > primeRiskierPosEv);

  // Extreme mismatch check (e.g. Man City vs League Two): #1 pick must NEVER be 1.02 or 12%
  const mismatchMarkets = calculateMatchMarkets({
    homeTeam: 'Manchester City',
    awayTeam: 'Bradford City',
    lambdaHome: 2.9,
    lambdaAway: 0.45,
    liveOdds: {
      '1': 1.07,
      'X': 12.0,
      '2': 26.0,
      'OVER_2.5_GOALS': 1.40,
      'UNDER_2.5_GOALS': 2.85,
      'HOME_OVER_0.5_GOALS': 1.02,
      'HOME_OVER_1.5_GOALS': 1.28,
      'AWAY_OVER_1.5_GOALS': 11.5
    }
  });
  const topPick = mismatchMarkets[0];
  assert.ok(topPick.probability >= 0.50, `Top pick probability too low: ${topPick.label} (${topPick.probability})`);
  assert.ok((topPick.decimalOdds ?? 0) >= 1.25, `Top pick odds too low: ${topPick.label} (${topPick.decimalOdds})`);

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

test('MatchAnalytics: overdispersion thickens tails, fatigue penalizes short rest, and live+steam rank properly', () => {
  // 1. Overdispersion alpha > 0 sums to 1.0 and increases tail probability (0-0 and Over 3.5) vs pure Poisson
  const poissonMat = computeDixonColesMatrix(1.6, 1.3, -0.08, 11, 0);
  const nbMat = computeDixonColesMatrix(1.6, 1.3, -0.08, 11, 0.08);
  let nbSum = 0;
  let pOver35Pois = 0;
  let pOver35Nb = 0;
  for (let h = 0; h < nbMat.length; h++) {
    for (let a = 0; a < nbMat[h].length; a++) {
      nbSum += nbMat[h][a];
      if (h + a >= 4) {
        pOver35Pois += poissonMat[h][a];
        pOver35Nb += nbMat[h][a];
      }
    }
  }
  assert.ok(Math.abs(nbSum - 1) < 1e-6);
  assert.ok(nbMat[0][0] > poissonMat[0][0]);
  assert.ok(pOver35Nb > pOver35Pois);

  // 2. Fatigue adjustment: Home on 2.5 days rest + 4 matches in 14d vs Away on 7 days rest
  const refMs = new Date('2026-12-15T20:00:00Z').getTime();
  const makeGame = (daysAgo: number) => ({
    eventId: String(daysAgo),
    date: new Date(refMs - daysAgo * 86400000).toISOString(),
    competition: 'EPL',
    isHome: true,
    opponent: 'Opp',
    teamGoals: 1,
    opponentGoals: 1,
    result: 'D' as const
  });
  const fat = computeFatigueAdjustment(
    [makeGame(2.5), makeGame(5.5), makeGame(9), makeGame(13)],
    [makeGame(7), makeGame(14)],
    refMs
  );
  assert.ok(fat.homeAttackMult < 1.0);
  assert.ok(fat.awayAttackMult > 1.0);
  assert.equal(fat.homeRestDays, 2.5);
  assert.equal(fat.awayRestDays, 7);

  // 3. Live odds outrank calibrated odds; sharp steam boosts +EV while drift damps it
  const liveScore = computeRiskAdjustedValueScore(0.60, 1.85, { oddsSource: 'live', lineMovement: 0 });
  const calScore = computeRiskAdjustedValueScore(0.60, 1.85, { oddsSource: 'calibrated', lineMovement: 0 });
  const steamScore = computeRiskAdjustedValueScore(0.60, 1.85, { oddsSource: 'live', lineMovement: 0.05 });
  const driftScore = computeRiskAdjustedValueScore(0.60, 1.85, { oddsSource: 'live', lineMovement: -0.06 });
  assert.ok(liveScore > calScore);
  assert.ok(steamScore > liveScore);
  assert.ok(driftScore < liveScore);

  // 4. Full total-line shift (open o4.5 -> close o3.5) correctly detects Under steam (negative Over drift)
  const markets = calculateMatchMarkets({
    homeTeam: 'Bayern Munich',
    awayTeam: 'Werder Bremen',
    lambdaHome: 2.3,
    lambdaAway: 1.2,
    liveOdds: { '1': 1.32, 'X': 5.5, '2': 6.5, 'OVER_3.5_GOALS': 1.64, 'UNDER_3.5_GOALS': 2.15 },
    mainTotalLine: 3.5,
    openOdds: { '1': 1.16, 'X': 7.5, '2': 9.5, 'OVER_4.5_GOALS': 2.15, 'UNDER_4.5_GOALS': 1.60 },
    openTotalLine: 4.5
  });
  const homeWin = markets.find((m) => m.code === '1')!;
  const under35 = markets.find((m) => m.code === 'UNDER_3.5_GOALS')!;
  assert.ok((homeWin.lineMovement ?? 0) < -0.04, `Expected negative homeWin drift, got ${homeWin.lineMovement}`);
  assert.ok((under35.lineMovement ?? 0) > 0.02, `Expected positive Under 3.5 steam, got ${under35.lineMovement}`);
});
