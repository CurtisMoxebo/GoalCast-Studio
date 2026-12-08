import test from 'node:test';
import assert from 'node:assert/strict';
import { runMatchPhysicsSimulation } from '../services/video/simulation/matchPhysicsEngine';

test('MatchPhysicsEngine: simulates deterministic 2D match with balls inside arena and valid clock progression', () => {
  const sim = runMatchPhysicsSimulation({
    width: 720,
    height: 1280,
    fps: 30,
    durationSeconds: 30,
    seed: 123456
  });

  // 0.75s kickoff whistle hold + 30s active play + 3.0s full-time outro = 33.75s (1013 frames)
  assert.equal(sim.frames.length, Math.round(33.75 * 30));
  assert.equal(sim.frames[0].clockLabel, 'GO!');
  // Balls remain stationary while the kickoff whistle is blowing (0.0s..0.5s)
  assert.equal(sim.frames[15].homeBall.x, sim.frames[0].homeBall.x);
  assert.equal(sim.frames[15].homeBall.y, sim.frames[0].homeBall.y);
  assert.equal(sim.frames[sim.frames.length - 1].clockLabel, 'FT');

  // Kickoff and fulltime audio events exist
  assert.ok(sim.audioEvents.some((e) => e.type === 'kickoff'));
  assert.ok(sim.audioEvents.some((e) => e.type === 'fulltime'));
  assert.ok(sim.audioEvents.some((e) => e.type === 'bounce'));

  // Every ball stays inside the arena or inside the goal net pocket
  const maxAllowed = sim.arenaRadius + sim.goalNetDepth;
  for (const frame of sim.frames) {
    const dh = Math.hypot(
      frame.homeBall.x - sim.arenaCenter.x,
      frame.homeBall.y - sim.arenaCenter.y
    );
    const da = Math.hypot(
      frame.awayBall.x - sim.arenaCenter.x,
      frame.awayBall.y - sim.arenaCenter.y
    );
    assert.ok(dh <= maxAllowed, `Home ball escaped arena on frame ${frame.frameIndex}: ${dh}`);
    assert.ok(da <= maxAllowed, `Away ball escaped arena on frame ${frame.frameIndex}: ${da}`);
  }

  // Final scores match recorded goal events
  const homeGoals = sim.goalMinutes.filter((g) => g.team === 'home').length;
  const awayGoals = sim.goalMinutes.filter((g) => g.team === 'away').length;
  assert.equal(sim.homeScore, homeGoals);
  assert.equal(sim.awayScore, awayGoals);
});

test('MatchPhysicsEngine: same seed reproduces identical outcome, different seeds vary', () => {
  const a = runMatchPhysicsSimulation({ durationSeconds: 20, seed: 42 });
  const b = runMatchPhysicsSimulation({ durationSeconds: 20, seed: 42 });
  const c = runMatchPhysicsSimulation({ durationSeconds: 20, seed: 99999 });

  assert.equal(a.homeScore, b.homeScore);
  assert.equal(a.awayScore, b.awayScore);
  assert.equal(a.frames[300].homeBall.x, b.frames[300].homeBall.x);
  assert.notEqual(a.frames[300].homeBall.x, c.frames[300].homeBall.x);
});
