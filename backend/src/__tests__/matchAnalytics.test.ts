import test from 'node:test';
import assert from 'node:assert/strict';
import {
  americanToDecimal,
  computeDixonColesMatrix,
  calculateMatchMarkets,
  estimateTeamStrength,
  resolveTeamTotalOverOdds
} from '../services/analytics/matchAnalyticsService';

test('MatchAnalytics: americanToDecimal converts positive and negative American odds', () => {
  assert.equal(americanToDecimal(150), 2.5);
  assert.equal(americanToDecimal(-200), 1.5);
  assert.equal(americanToDecimal('+215'), 3.15);
  assert.equal(americanToDecimal('-135'), 1.74);
  assert.equal(americanToDecimal(null), null);
});

test('MatchAnalytics: Dixon-Coles matrix sums to 1.0 and obeys probabilities', () => {
  const m = computeDixonColesMatrix(1.8, 1.1);
  let sum = 0;
  for (const row of m) {
    for (const p of row) {
      assert.ok(p >= 0 && p <= 1);
      sum += p;
    }
  }
  assert.ok(Math.abs(sum - 1) < 1e-6);
});

test('MatchAnalytics: calculateMatchMarkets returns all 20 markets sorted by best betting value', () => {
  const markets = calculateMatchMarkets({
    homeTeam: 'Arsenal',
    awayTeam: 'Chelsea',
    lambdaHome: 2.1,
    lambdaAway: 1.0,
    liveOdds: {
      '1': 2.2, // Big +EV since lambdaHome=2.1 vs 1.0 gives ~63% win prob -> EV ~ +38%
      'X': 3.6,
      '2': 3.5,
      'OVER_2.5_GOALS': 1.75,
      'UNDER_2.5_GOALS': 2.05,
      'BTTS_YES': 1.80,
      'HOME_OVER_0.5_GOALS': 1.15
    }
  });

  assert.equal(markets.length, 20);
  // Sorted descending by valueScore
  for (let i = 1; i < markets.length; i++) {
    assert.ok(markets[i - 1].valueScore >= markets[i].valueScore);
  }
  const homeWin = markets.find((m) => m.code === '1')!;
  assert.ok(homeWin.probability > 0.55);
  assert.equal(homeWin.decimalOdds, 2.2);
  assert.ok((homeWin.expectedValue ?? 0) > 0.2);
});

test('MatchAnalytics: estimateTeamStrength weights recent form & shots', () => {
  const strong = estimateTeamStrength(
    [
      {
        eventId: '1',
        date: '2026-12-01',
        competition: 'EPL',
        isHome: true,
        opponent: 'Team B',
        teamGoals: 3,
        opponentGoals: 0,
        result: 'W',
        possessionPct: 64,
        totalShots: 18,
        shotsOnTarget: 8,
        corners: 7
      }
    ],
    true
  );
  assert.ok(strong.attack > 1.32);
  assert.ok(strong.defense < 1.32);
});

test('MatchAnalytics: resolveTeamTotalOverOdds picks Over side for both favorites and underdogs', () => {
  // Team 361 style (Over 1.5 = 1.83, Under 1.5 = 1.84)
  const closeTeam = resolveTeamTotalOverOdds({
    0.5: [1.15, 4.53],
    1.5: [1.83, 1.84],
    2.5: [3.68, 1.22],
    3.5: [7.9, 1.04]
  });
  assert.equal(closeTeam[0.5], 1.15);
  assert.equal(closeTeam[1.5], 1.83);
  assert.equal(closeTeam[2.5], 3.68);

  // Out-of-order underdog where Over 1.5 = 2.46 > Under 1.5 = 1.46
  const underdog = resolveTeamTotalOverOdds({
    0.5: [3.13, 1.3],
    1.5: [1.46, 2.46],
    2.5: [1.09, 5.71]
  });
  assert.equal(underdog[0.5], 1.3);
  assert.equal(underdog[1.5], 2.46);
  assert.equal(underdog[2.5], 5.71);
});
