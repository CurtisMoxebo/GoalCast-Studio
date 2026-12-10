import test from 'node:test';
import assert from 'node:assert/strict';
import { mobileApi } from '../services/api';
import {
  buildRecapDefaultDescription,
  buildSimulationDefaultDescription
} from '../utils/dateUtils';
import {
  areAllGameScoresSet,
  evaluateSelectionFromScore,
  evaluateGameStatusFromScore,
  evaluateGroupStatusFromScores
} from '../utils/scoreEvaluator';

test('Mobile Score Evaluator: missing score always evaluates to PENDING', () => {
  assert.equal(
    evaluateGameStatusFromScore({
      homeScore: null,
      awayScore: null,
      selections: [{ code: 'BTTS_YES', label: 'Both Teams to Score - Yes' }]
    }),
    'PENDING'
  );
  assert.equal(
    evaluateGameStatusFromScore({
      homeScore: 2,
      awayScore: null,
      selections: [{ code: '1', label: 'Home Win' }]
    }),
    'PENDING'
  );
});

test('Mobile Score Evaluator: BTTS, Team Goals, Total Goals, 1X2, Double Chance, and DNB', () => {
  // BTTS
  assert.equal(evaluateSelectionFromScore('BTTS_YES', 2, 5), 'HIT');
  assert.equal(evaluateSelectionFromScore('BTTS_YES', 5, 0), 'MISS');
  assert.equal(evaluateSelectionFromScore('BTTS_NO', 5, 0), 'HIT');
  assert.equal(evaluateSelectionFromScore('BTTS_NO', 2, 1), 'MISS');

  // Team goals Over/Under (e.g. team to score at least 1.5 goals -> >= 2 goals)
  assert.equal(evaluateSelectionFromScore('HOME_OVER_1.5_GOALS', 2, 0), 'HIT');
  assert.equal(evaluateSelectionFromScore('HOME_OVER_1.5_GOALS', 1, 0), 'MISS');
  assert.equal(evaluateSelectionFromScore('AWAY_OVER_1.5_GOALS', 1, 2), 'HIT');
  assert.equal(evaluateSelectionFromScore('AWAY_OVER_1.5_GOALS', 1, 1), 'MISS');
  assert.equal(evaluateSelectionFromScore('HOME_UNDER_1.5_GOALS', 1, 2), 'HIT');
  assert.equal(evaluateSelectionFromScore('HOME_UNDER_1.5_GOALS', 2, 2), 'MISS');

  // Total match goals Over/Under
  assert.equal(evaluateSelectionFromScore('OVER_2.5_GOALS', 2, 1), 'HIT');
  assert.equal(evaluateSelectionFromScore('OVER_2.5_GOALS', 1, 1), 'MISS');
  assert.equal(evaluateSelectionFromScore('UNDER_2.5_GOALS', 1, 1), 'HIT');
  assert.equal(evaluateSelectionFromScore('UNDER_2.5_GOALS', 3, 0), 'MISS');

  // Match result (1X2)
  assert.equal(evaluateSelectionFromScore('1', 2, 1), 'HIT');
  assert.equal(evaluateSelectionFromScore('1', 1, 1), 'MISS');
  assert.equal(evaluateSelectionFromScore('X', 1, 1), 'HIT');
  assert.equal(evaluateSelectionFromScore('2', 0, 2), 'HIT');

  // Double Chance (1X, X2, 12)
  assert.equal(evaluateSelectionFromScore('1X', 1, 1), 'HIT');
  assert.equal(evaluateSelectionFromScore('1X', 0, 1), 'MISS');
  assert.equal(evaluateSelectionFromScore('X2', 2, 2), 'HIT');
  assert.equal(evaluateSelectionFromScore('12', 2, 1), 'HIT');
  assert.equal(evaluateSelectionFromScore('12', 0, 0), 'MISS');

  // Draw No Bet (Tie No Bet)
  assert.equal(evaluateSelectionFromScore('1 DNB', 2, 1), 'HIT');
  assert.equal(evaluateSelectionFromScore('1 DNB', 1, 1), 'HIT');
  assert.equal(evaluateSelectionFromScore('1 DNB', 0, 1), 'MISS');
  assert.equal(evaluateSelectionFromScore('2 DNB', 1, 2), 'HIT');
  assert.equal(evaluateSelectionFromScore('2 DNB', 2, 0), 'MISS');
});

test('Mobile Score Evaluator: group status enforces 1 MISS = group MISS, ALL HIT = group HIT', () => {
  assert.equal(
    evaluateGroupStatusFromScores([
      { homeScore: 2, awayScore: 1, selections: [{ code: '1' }] },
      { homeScore: 5, awayScore: 0, selections: [{ code: 'BTTS_YES' }] }, // MISS
      { homeScore: null, awayScore: null, selections: [{ code: '1X' }] } // PENDING
    ]),
    'MISS'
  );

  assert.equal(
    evaluateGroupStatusFromScores([
      { homeScore: 2, awayScore: 1, selections: [{ code: '1' }] },
      { homeScore: 2, awayScore: 5, selections: [{ code: 'BTTS_YES' }] }
    ]),
    'HIT'
  );

  assert.equal(
    evaluateGroupStatusFromScores([
      { homeScore: 2, awayScore: 1, selections: [{ code: '1' }] },
      { homeScore: null, awayScore: null, selections: [{ code: '1X' }] }
    ]),
    'PENDING'
  );
});

test('Mobile Score API: exposes updateGameScore, fetchAiGroupScores, generateRecapVideo, and recap URL', () => {
  assert.equal(typeof mobileApi.updateGameScore, 'function');
  assert.equal(typeof mobileApi.fetchAiGroupScores, 'function');
  assert.equal(typeof mobileApi.generateRecapVideo, 'function');
  assert.equal(typeof mobileApi.generateSimulationVideo, 'function');

  const simDesc = buildSimulationDefaultDescription('Real Madrid', 'Barcelona', 'La Liga');
  assert.ok(simDesc.includes('Real Madrid vs Barcelona'));
  assert.ok(!simDesc.includes('#simulation'));
  assert.ok(simDesc.includes('#RealMadrid #Barcelona'));

  assert.equal(areAllGameScoresSet([]), false);
  assert.equal(
    areAllGameScoresSet([
      { homeScore: 2, awayScore: 1, selections: [{ code: '1' }] },
      { homeScore: null, awayScore: null, selections: [{ code: '1X' }] }
    ]),
    false
  );
  assert.equal(
    areAllGameScoresSet([
      { homeScore: 2, awayScore: 1, selections: [{ code: '1' }] },
      { homeScore: 0, awayScore: 0, selections: [{ code: 'X' }] }
    ]),
    true
  );

  const viewUrl = mobileApi.getRecapImageUrl('group_123');
  assert.ok(viewUrl.includes('/api/predictions/recap-image/group_123'));
  assert.ok(!viewUrl.includes('download=1'));

  // 2026-11-25 is a Wednesday -> #midweek
  const midweekDesc = buildRecapDefaultDescription('2026-11-25');
  assert.equal(
    midweekDesc,
    'Recap for the football predictions for Wednesday 25th November 2026 ⚽🔥\n#football #soccer #predictions #midweek #fyp'
  );

  // 2026-11-28 is a Saturday -> #weekend
  const weekendDesc = buildRecapDefaultDescription('2026-11-28');
  assert.equal(
    weekendDesc,
    'Recap for the football predictions for Saturday 28th November 2026 ⚽🔥\n#football #soccer #predictions #weekend #fyp'
  );
});
