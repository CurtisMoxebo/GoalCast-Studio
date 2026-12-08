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

  // 0.75s kickoff + 15s 1st half + 1.8s HT break + 15s 2nd half + 3.0s FT = 35.55s
  assert.equal(sim.frames.length, Math.round(35.55 * 30));
  assert.equal(sim.frames[0].clockLabel, 'GO!');
  // Balls remain stationary while the kickoff whistle is blowing (0.0s..0.5s)
  assert.equal(sim.frames[15].homeBall.x, sim.frames[0].homeBall.x);
  assert.equal(sim.frames[15].homeBall.y, sim.frames[0].homeBall.y);
  assert.equal(sim.frames[sim.frames.length - 1].clockLabel, 'FT');

  // Kickoff, halftime, and fulltime audio events exist
  assert.ok(sim.audioEvents.some((e) => e.type === 'kickoff'));
  assert.ok(sim.audioEvents.some((e) => e.type === 'halftime'));
  assert.ok(sim.audioEvents.some((e) => e.type === 'fulltime'));
  assert.ok(sim.audioEvents.some((e) => e.type === 'bounce'));

  // Ring stops rotating during Half-Time break
  const htFrames = sim.frames.filter((fr) => fr.clockPhase === 'HALFTIME');
  assert.ok(htFrames.length > 10, 'Should have Half-Time break frames');
  assert.equal(htFrames[0].goalAngle, htFrames[htFrames.length - 1].goalAngle, 'Ring must stop during HT');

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

  // Rotation direction stays consistent in 1st half and reverses in 2nd half
  const fFirstHalfA = sim.frames.find(
    (fr) => fr.matchMinute >= 5 && fr.matchMinute <= 40 && !fr.goalCelebration
  );
  const fFirstHalfB = fFirstHalfA ? sim.frames[fFirstHalfA.frameIndex + 1] : undefined;
  const fSecondHalfA = sim.frames.find(
    (fr) => fr.matchMinute >= 50 && fr.matchMinute <= 85 && !fr.goalCelebration
  );
  const fSecondHalfB = fSecondHalfA ? sim.frames[fSecondHalfA.frameIndex + 1] : undefined;
  assert.ok(fFirstHalfA && fFirstHalfB && fSecondHalfA && fSecondHalfB);
  const dir1 = Math.sign(fFirstHalfB.goalAngle - fFirstHalfA.goalAngle);
  const dir2 = Math.sign(fSecondHalfB.goalAngle - fSecondHalfA.goalAngle);
  assert.notEqual(dir1, 0);
  assert.equal(dir2, -dir1, 'Goal ring rotation direction must reverse in 2nd half');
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
