import test from 'node:test';
import assert from 'node:assert/strict';
import { videoPipelineRegistry, VideoPipelineRegistry } from '../services/video/pipelines/videoPipelineRegistry';
import { recapVideoPipeline } from '../services/video/pipelines/recapVideoPipeline';
import { VideoValidationError } from '../services/video/pipelines/videoTypes';

test('VideoPipelineRegistry: registers PREDICTION and RECAP and supports custom video types', () => {
  const types = videoPipelineRegistry.listTypes();
  assert.ok(types.includes('PREDICTION'));
  assert.ok(types.includes('RECAP'));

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
