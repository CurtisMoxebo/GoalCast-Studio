import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateSelectionFromScore,
  evaluateGameStatusFromScore,
  evaluateGroupStatusFromScores
} from '../services/predictions/scoreEvaluator';
import { overlayGenerator } from '../services/video/overlayGenerator';

test('ScoreEvaluator: missing homeScore or awayScore always returns PENDING', () => {
  assert.equal(evaluateGameStatusFromScore({ selections: [{ code: 'BTTS_YES' }], homeScore: null, awayScore: null }), 'PENDING');
  assert.equal(evaluateGameStatusFromScore({ selections: [{ code: 'BTTS_YES' }], homeScore: 2, awayScore: null }), 'PENDING');
  assert.equal(evaluateGameStatusFromScore({ selections: [{ code: 'BTTS_YES' }], homeScore: null, awayScore: 1 }), 'PENDING');
});

test('ScoreEvaluator: BTTS Yes/No', () => {
  assert.equal(evaluateSelectionFromScore('BTTS_YES', 2, 5), 'HIT');
  assert.equal(evaluateSelectionFromScore('BTTS_YES', 5, 0), 'MISS');
  assert.equal(evaluateSelectionFromScore('BTTS_NO', 5, 0), 'HIT');
  assert.equal(evaluateSelectionFromScore('BTTS_NO', 2, 1), 'MISS');
});

test('ScoreEvaluator: team goals over/under', () => {
  assert.equal(evaluateSelectionFromScore('HOME_OVER_1.5_GOALS', 2, 0), 'HIT');
  assert.equal(evaluateSelectionFromScore('HOME_OVER_1.5_GOALS', 1, 3), 'MISS');
  assert.equal(evaluateSelectionFromScore('AWAY_OVER_1.5_GOALS', 0, 2), 'HIT');
  assert.equal(evaluateSelectionFromScore('AWAY_OVER_1.5_GOALS', 3, 1), 'MISS');
  assert.equal(evaluateSelectionFromScore('HOME_UNDER_1.5_GOALS', 1, 2), 'HIT');
  assert.equal(evaluateSelectionFromScore('AWAY_UNDER_0.5_GOALS', 2, 0), 'HIT');
});

test('ScoreEvaluator: total match goals over/under', () => {
  assert.equal(evaluateSelectionFromScore('OVER_2.5_GOALS', 2, 1), 'HIT');
  assert.equal(evaluateSelectionFromScore('OVER_2.5_GOALS', 1, 1), 'MISS');
  assert.equal(evaluateSelectionFromScore('UNDER_2.5_GOALS', 1, 1), 'HIT');
  assert.equal(evaluateSelectionFromScore('UNDER_2.5_GOALS', 3, 0), 'MISS');
});

test('ScoreEvaluator: 1X2, Double Chance, and Draw No Bet (Tie No Bet)', () => {
  // 1X2
  assert.equal(evaluateSelectionFromScore('1', 2, 1), 'HIT');
  assert.equal(evaluateSelectionFromScore('1', 1, 1), 'MISS');
  assert.equal(evaluateSelectionFromScore('X', 1, 1), 'HIT');
  assert.equal(evaluateSelectionFromScore('2', 0, 2), 'HIT');

  // Double Chance
  assert.equal(evaluateSelectionFromScore('1X', 1, 1), 'HIT');
  assert.equal(evaluateSelectionFromScore('1X', 0, 2), 'MISS');
  assert.equal(evaluateSelectionFromScore('X2', 1, 1), 'HIT');
  assert.equal(evaluateSelectionFromScore('12', 2, 0), 'HIT');
  assert.equal(evaluateSelectionFromScore('12', 1, 1), 'MISS');

  // Draw No Bet (Tie No Bet)
  assert.equal(evaluateSelectionFromScore('1 DNB', 2, 0), 'HIT');
  assert.equal(evaluateSelectionFromScore('1 DNB', 1, 1), 'HIT'); // tie = push/no-loss
  assert.equal(evaluateSelectionFromScore('1 DNB', 0, 1), 'MISS');
  assert.equal(evaluateSelectionFromScore('2 DNB', 1, 2), 'HIT');
  assert.equal(evaluateSelectionFromScore('2 DNB', 2, 2), 'HIT');
  assert.equal(evaluateSelectionFromScore('2 DNB', 3, 0), 'MISS');
});

test('ScoreEvaluator: multi-selection game and group status aggregation', () => {
  // Multi-selection: both must hit
  assert.equal(
    evaluateGameStatusFromScore({ selections: [{ code: '1' }, { code: 'OVER_2.5_GOALS' }], homeScore: 2, awayScore: 1 }),
    'HIT'
  );
  assert.equal(
    evaluateGameStatusFromScore({ selections: [{ code: '1' }, { code: 'OVER_2.5_GOALS' }], homeScore: 1, awayScore: 0 }),
    'MISS'
  );

  // Group status: all HIT -> HIT, any MISS -> MISS, otherwise PENDING
  assert.equal(
    evaluateGroupStatusFromScores([
      { selections: [{ code: 'BTTS_YES' }], homeScore: 2, awayScore: 5 },
      { selections: [{ code: 'HOME_OVER_1.5_GOALS' }], homeScore: 2, awayScore: 0 }
    ]),
    'HIT'
  );
  assert.equal(
    evaluateGroupStatusFromScores([
      { selections: [{ code: 'BTTS_YES' }], homeScore: 5, awayScore: 0 },
      { selections: [{ code: 'HOME_OVER_1.5_GOALS' }], homeScore: null, awayScore: null }
    ]),
    'MISS'
  );
  assert.equal(
    evaluateGroupStatusFromScores([
      { selections: [{ code: 'BTTS_YES' }], homeScore: 2, awayScore: 5 },
      { selections: [{ code: 'HOME_OVER_1.5_GOALS' }], homeScore: null, awayScore: null }
    ]),
    'PENDING'
  );
});

test('OverlayGenerator.formatShortPrediction: preserves Home/Away for team goals & corners', () => {
  assert.equal(
    overlayGenerator.formatShortPrediction('HOME_OVER_0.5_GOALS', 'Home Team Over 0.5 Goals'),
    'Home Over 0.5'
  );
  assert.equal(
    overlayGenerator.formatShortPrediction('AWAY_OVER_1.5_GOALS', 'Away Team Over 1.5 Goals'),
    'Away Over 1.5'
  );
  assert.equal(
    overlayGenerator.formatShortPrediction('HOME_UNDER_1.5_GOALS', 'Home Team Under 1.5 Goals'),
    'Home Under 1.5'
  );
  assert.equal(
    overlayGenerator.formatShortPrediction('AWAY_UNDER_0.5_GOALS', 'Away Team Under 0.5 Goals'),
    'Away Under 0.5'
  );
  assert.equal(
    overlayGenerator.formatShortPrediction('OVER_2.5_GOALS', 'Over 2.5 Goals'),
    'Over 2.5'
  );
  assert.equal(
    overlayGenerator.formatShortPrediction('CS_2_1', 'Exact Score 2 - 1'),
    'CS 2-1'
  );
});
