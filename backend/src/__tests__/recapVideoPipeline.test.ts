import test from 'node:test';
import assert from 'node:assert/strict';
import { videoPipelineRegistry, VideoPipelineRegistry } from '../services/video/pipelines/videoPipelineRegistry';
import { recapVideoPipeline } from '../services/video/pipelines/recapVideoPipeline';
import { correctScoreVideoPipeline } from '../services/video/pipelines/correctScoreVideoPipeline';
import { VideoValidationError } from '../services/video/pipelines/videoTypes';
import { evaluateSelectionFromScore } from '../services/predictions/scoreEvaluator';

test('VideoPipelineRegistry: registers PREDICTION, RECAP, and CORRECT_SCORE and supports custom video types', () => {
  const types = videoPipelineRegistry.listTypes();
  assert.ok(types.includes('PREDICTION'));
  assert.ok(types.includes('RECAP'));
  assert.ok(types.includes('CORRECT_SCORE'));

  // Exact score evaluation in scoreEvaluator
  assert.equal(evaluateSelectionFromScore('CS_2_1', 2, 1), 'HIT');
  assert.equal(evaluateSelectionFromScore('CS_2_1', 2, 0), 'MISS');

  // CorrectScoreVideoPipeline validation & scripts
  assert.throws(
    () =>
      correctScoreVideoPipeline.validate({
        type: 'CORRECT_SCORE',
        jobId: 'cs_1',
        targetDate: '2026-12-05',
        games: []
      }),
    VideoValidationError
  );
  assert.doesNotThrow(() =>
    correctScoreVideoPipeline.validate({
      type: 'CORRECT_SCORE',
      jobId: 'cs_2',
      targetDate: '2026-12-05',
      games: [
        {
          homeTeam: 'Arsenal',
          awayTeam: 'Chelsea',
          competition: 'Premier League',
          kickoffTime: '2026-12-05T17:00:00Z',
          predictedHomeScore: 2,
          predictedAwayScore: 1
        }
      ]
    })
  );
  const csIntro = correctScoreVideoPipeline.buildIntroSpeech(4, '2026-12-05');
  assert.match(csIntro, /^These are our best picks for 4 exact scores for /i);

  const csMatchIntro = correctScoreVideoPipeline.buildMatchIntroSpeech(0, {
    homeTeam: 'Arsenal',
    awayTeam: 'Chelsea',
    competition: 'Premier League',
    kickoffTime: '2026-12-05T17:00:00Z',
    predictedHomeScore: 2,
    predictedAwayScore: 1
  });
  assert.equal(csMatchIntro, 'Match 1: Arsenal versus Chelsea.');
  assert.ok(!csMatchIntro.includes('Premier League'));

  const csOutro = correctScoreVideoPipeline.buildOutroSpeech();
  assert.ok(!/\b(cash|bet|betting|wager|slip|gambl)\b/i.test(csOutro));

  const revealSpeech = correctScoreVideoPipeline.buildScoreRevealSpeech({
    homeTeam: 'Arsenal',
    awayTeam: 'Chelsea',
    competition: 'Premier League',
    kickoffTime: '2026-12-05T17:00:00Z',
    predictedHomeScore: 2,
    predictedAwayScore: 1
  });
  assert.match(revealSpeech, /2 to 1 win for Arsenal/);

  const customRegistry = new VideoPipelineRegistry();
  customRegistry.register({
    type: 'HIGHLIGHTS' as any,
    validate: () => {},
    render: async () => ({ videoPath: '/tmp/h.mp4', durationSeconds: 10 })
  });
  assert.ok(customRegistry.listTypes().includes('HIGHLIGHTS'));
  assert.throws(() => customRegistry.get('UNKNOWN_TYPE'), VideoValidationError);
});

test('RecapVideoPipeline.validate: rejects empty group or any game missing homeScore/awayScore', () => {
  assert.throws(
    () =>
      recapVideoPipeline.validate({
        type: 'RECAP',
        jobId: 'recap_1',
        groupId: 'grp_1',
        targetDate: '2026-12-03',
        games: []
      }),
    VideoValidationError
  );

  assert.throws(
    () =>
      recapVideoPipeline.validate({
        type: 'RECAP',
        jobId: 'recap_2',
        groupId: 'grp_1',
        targetDate: '2026-12-03',
        games: [
          {
            homeTeam: 'Arsenal',
            awayTeam: 'Chelsea',
            competition: 'Premier League',
            kickoffTime: '2026-12-03T18:00:00Z',
            homeScore: 2,
            awayScore: 1,
            selections: [{ code: 'BTTS_YES', label: 'BTTS Yes', spokenText: 'Both teams to score' }]
          },
          {
            homeTeam: 'Real Madrid',
            awayTeam: 'Barcelona',
            competition: 'La Liga',
            kickoffTime: '2026-12-03T20:00:00Z',
            homeScore: null,
            awayScore: null,
            selections: [{ code: '1', label: 'Home Win', spokenText: 'Real Madrid to win' }]
          }
        ]
      }),
    /All game scores must be set/
  );
});

test('RecapVideoPipeline.validate: accepts group when every game has valid non-negative integer scores', () => {
  assert.doesNotThrow(() =>
    recapVideoPipeline.validate({
      type: 'RECAP',
      jobId: 'recap_3',
      groupId: 'grp_1',
      targetDate: '2026-12-03',
      games: [
        {
          homeTeam: 'Arsenal',
          awayTeam: 'Chelsea',
          competition: 'Premier League',
          kickoffTime: '2026-12-03T18:00:00Z',
          homeScore: 2,
          awayScore: 1,
          selections: [{ code: 'BTTS_YES', label: 'BTTS Yes', spokenText: 'Both teams to score' }]
        }
      ]
    })
  );
});

test('RecapVideoPipeline script builders: clean sweep congratulates; lowercase hit/miss for natural TTS; hits ordered before misses', () => {
  const sweepIntro = recapVideoPipeline.buildIntroSpeech(4, 4, 0);
  assert.match(sweepIntro, /4 out of 4/);
  assert.match(sweepIntro, /congratulations/i);
  assert.ok(!/\bHIT\b/.test(sweepIntro), 'Should use lowercase "hit" so TTS does not spell H-I-T');

  const partialIntro = recapVideoPipeline.buildIntroSpeech(3, 5, 2);
  assert.match(partialIntro, /3 out of 5/);
  assert.match(partialIntro, /2 misses/i);
  assert.ok(!/\bHIT\b/.test(partialIntro), 'Should use lowercase "hit" so TTS does not spell H-I-T');

  assert.match(recapVideoPipeline.buildMissSectionIntroSpeech(1), /1 miss\b/);
  assert.match(recapVideoPipeline.buildMissSectionIntroSpeech(2), /2 misses\b/);

  const ordered = recapVideoPipeline.orderRecapGames([
    { id: 'm1', status: 'MISS' as const },
    { id: 'h1', status: 'HIT' as const },
    { id: 'm2', status: 'MISS' as const },
    { id: 'h2', status: 'HIT' as const }
  ]);
  assert.deepEqual(
    ordered.map((g) => g.id),
    ['h1', 'h2', 'm1', 'm2']
  );

  const scoreLine = recapVideoPipeline.buildGameScoreSpeech(0, {
    homeTeam: 'Arsenal',
    awayTeam: 'Chelsea',
    competition: 'Premier League',
    kickoffTime: '2026-12-03T18:00:00Z',
    homeScore: 2,
    awayScore: 1,
    status: 'HIT',
    selections: [{ code: 'BTTS_YES', label: 'BTTS Yes', spokenText: 'Both teams to score' }]
  });
  assert.match(scoreLine, /Arsenal/);
  assert.match(scoreLine, /2 to 1/);

  const hitVerdict = recapVideoPipeline.buildGameVerdictSpeech({
    homeTeam: 'Arsenal',
    awayTeam: 'Chelsea',
    competition: 'Premier League',
    kickoffTime: '2026-12-03T18:00:00Z',
    homeScore: 2,
    awayScore: 1,
    status: 'HIT',
    selections: [{ code: 'BTTS_YES', label: 'BTTS Yes', spokenText: 'Both teams to score' }]
  });
  assert.match(hitVerdict, /\bhit\b/);
  assert.ok(!/\bHIT\b/.test(hitVerdict), 'Should use lowercase "hit" for TTS');

  const missVerdict = recapVideoPipeline.buildGameVerdictSpeech({
    homeTeam: 'Arsenal',
    awayTeam: 'Chelsea',
    competition: 'Premier League',
    kickoffTime: '2026-12-03T18:00:00Z',
    homeScore: 2,
    awayScore: 0,
    status: 'MISS',
    selections: [{ code: 'BTTS_YES', label: 'BTTS Yes', spokenText: 'Both teams to score' }]
  });
  assert.match(missVerdict, /\bmiss\b/);
  assert.ok(!/\bMISS\b/.test(missVerdict), 'Should use lowercase "miss" for TTS');
});
