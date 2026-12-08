export interface Vec2 {
  x: number;
  y: number;
}

export interface BallState {
  team: 'home' | 'away';
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  trail: Vec2[];
}

export interface SparkParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
  size: number;
}

export interface SimulationAudioEvent {
  timeSec: number;
  type: 'kickoff' | 'halftime' | 'bounce' | 'ballHit' | 'goal' | 'fulltime';
  team?: 'home' | 'away';
  intensity?: number;
}

export interface GoalCelebrationState {
  team: 'home' | 'away';
  minute: number;
  remainingSec: number;
  maxSec: number;
}

export interface SimulationFrameSnapshot {
  frameIndex: number;
  timeSec: number;
  clockLabel: string;
  clockPhase: 'KICKOFF' | 'FIRST_HALF' | 'HALFTIME' | 'LATE' | 'STOPPAGE' | 'FULLTIME';
  matchMinute: number;
  homeScore: number;
  awayScore: number;
  homeGoalMinutes: number[];
  awayGoalMinutes: number[];
  goalAngle: number;
  goalHalfAngle: number;
  ringPulse: number;
  homeBall: { x: number; y: number; radius: number; trail: Vec2[] };
  awayBall: { x: number; y: number; radius: number; trail: Vec2[] };
  particles: SparkParticle[];
  goalCelebration: GoalCelebrationState | null;
}

export interface SimulationResult {
  width: number;
  height: number;
  fps: number;
  durationSeconds: number;
  arenaCenter: Vec2;
  arenaRadius: number;
  goalNetDepth: number;
  homeScore: number;
  awayScore: number;
  frames: SimulationFrameSnapshot[];
  audioEvents: SimulationAudioEvent[];
  goalMinutes: { team: 'home' | 'away'; minute: number; timeSec: number }[];
}

export interface SimulationOptions {
  width?: number;
  height?: number;
  fps?: number;
  durationSeconds?: number;
  seed?: number;
  homeTeamColor?: string;
  awayTeamColor?: string;
}

function createMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Pure 2D physics simulation engine for the Neon Football Simulator video.
 * Simulates two team-crest balls bouncing inside a circular neon arena with a
 * rotating goal net, elastic collisions, glowing trails, spark particles,
 * live match clock, and timestamped audio events.
 */
export function runMatchPhysicsSimulation(options: SimulationOptions = {}): SimulationResult {
  const width = options.width ?? 720;
  const height = options.height ?? 1280;
  const fps = options.fps ?? 30;
  const playDurationSeconds = Math.max(15, Math.min(90, options.durationSeconds ?? 60));
  const seed =
    options.seed !== undefined
      ? options.seed
      : Math.floor(Date.now() ^ (Math.random() * 0xffffffff));
  const rand = createMulberry32(seed);

  const arenaCenter: Vec2 = { x: width / 2, y: Math.round(height * 0.54) };
  const arenaRadius = Math.round(width * 0.398); // ~287px on 720w (wider ring)
  const ballRadius = Math.round(width * 0.050); // ~36px on 720w
  const goalHalfAngle = 0.205; // tighter goal post opening (~118px wide for 72px ball)
  const goalHalfWidth = arenaRadius * goalHalfAngle;
  const goalNetDepth = Math.round(ballRadius * 1.95); // ~70px deep (fits full ball & stays within frame)

  const gravity = 760;
  const minSpeed = 330;
  const maxSpeed = 880;
  const trailLength = 18;

  // Timeline:
  // 0.00s..0.75s: Kickoff whistle blows, balls held still, clock shows "GO!"
  // 0.75s..halftimeStartSec: 1st Half (1'->45', half of playDurationSeconds)
  // halftimeStartSec..secondHalfStartSec: Half-Time break (1.8s): ring stops, single whistle blows, balls reset
  // secondHalfStartSec..fulltimeStartSec: 2nd Half (46'->90', ring reverses direction)
  // fulltimeStartSec..end: Full-time triple whistle, game stops, 3.0s FT outro
  const kickoffReleaseSec = 0.75;
  const halfPlaySec = playDurationSeconds / 2;
  const halftimeBreakSec = 1.8;
  const fulltimeOutroSec = 3.0;
  const halftimeStartSec = kickoffReleaseSec + halfPlaySec;
  const secondHalfStartSec = halftimeStartSec + halftimeBreakSec;
  const fulltimeStartSec = secondHalfStartSec + halfPlaySec;
  const durationSeconds = fulltimeStartSec + fulltimeOutroSec;

  const totalFrames = Math.round(durationSeconds * fps);
  const dt = 1 / fps;

  let homeScore = 0;
  let awayScore = 0;
  let goalAngle = (rand() * Math.PI * 2) - Math.PI;
  const firstHalfGoalAngularSpeed = (rand() > 0.5 ? 1 : -1) * (0.74 + rand() * 0.16);
  let ringPulse = 0;
  let goalPauseRemaining = 0;
  let goalCelebration: GoalCelebrationState | null = null;

  let lastBounceAudioTime = -1;
  let lastBallHitAudioTime = -1;

  const audioEvents: SimulationAudioEvent[] = [];
  const goalMinutes: { team: 'home' | 'away'; minute: number; timeSec: number }[] = [];
  const particles: SparkParticle[] = [];

  const spawnBalls = (): { home: BallState; away: BallState } => {
    const hSpeed = 360 + rand() * 220;
    const aSpeed = 360 + rand() * 220;
    const hAngle = (rand() * 0.9 - 0.45) * Math.PI;
    const aAngle = Math.PI + (rand() * 0.9 - 0.45) * Math.PI;

    return {
      home: {
        team: 'home',
        x: arenaCenter.x - ballRadius * 1.55,
        y: arenaCenter.y - arenaRadius * 0.36,
        vx: Math.cos(hAngle) * hSpeed,
        vy: Math.sin(hAngle) * hSpeed - 80,
        radius: ballRadius,
        trail: []
      },
      away: {
        team: 'away',
        x: arenaCenter.x + ballRadius * 1.55,
        y: arenaCenter.y - arenaRadius * 0.36,
        vx: Math.cos(aAngle) * aSpeed,
        vy: Math.sin(aAngle) * aSpeed - 80,
        radius: ballRadius,
        trail: []
      }
    };
  };

  let { home: homeBall, away: awayBall } = spawnBalls();

  const clampSpeed = (ball: BallState) => {
    const speed = Math.hypot(ball.vx, ball.vy);
    if (speed < 1e-4) {
      ball.vx = minSpeed * (rand() > 0.5 ? 1 : -1);
      ball.vy = -minSpeed * 0.5;
      return;
    }
    if (speed < minSpeed) {
      const scale = minSpeed / speed;
      ball.vx *= scale;
      ball.vy *= scale;
    } else if (speed > maxSpeed) {
      const scale = maxSpeed / speed;
      ball.vx *= scale;
      ball.vy *= scale;
    }
  };

  const spawnSparks = (x: number, y: number, count: number, colors: string[], speedScale = 1) => {
    for (let i = 0; i < count; i++) {
      const ang = rand() * Math.PI * 2;
      const spd = (90 + rand() * 280) * speedScale;
      const maxLife = 0.28 + rand() * 0.42;
      particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: maxLife,
        maxLife,
        color: colors[Math.floor(rand() * colors.length)],
        size: 2.5 + rand() * 4.5
      });
    }
  };

  // Kickoff, Half-Time (single whistle), and Full-Time whistles
  audioEvents.push({ timeSec: 0.12, type: 'kickoff' });
  audioEvents.push({ timeSec: halftimeStartSec, type: 'halftime' });
  audioEvents.push({ timeSec: fulltimeStartSec, type: 'fulltime' });

  let secondHalfRespawned = false;
  const frames: SimulationFrameSnapshot[] = [];

  for (let f = 0; f < totalFrames; f++) {
    const timeSec = f * dt;

    // Match clock computation
    let clockLabel = 'GO!';
    let clockPhase: SimulationFrameSnapshot['clockPhase'] = 'KICKOFF';
    let matchMinute = 0;

    if (timeSec < kickoffReleaseSec) {
      clockLabel = 'GO!';
      clockPhase = 'KICKOFF';
      matchMinute = 0;
    } else if (timeSec < halftimeStartSec) {
      const progress1 = Math.min(1, (timeSec - kickoffReleaseSec) / halfPlaySec);
      matchMinute = Math.max(1, Math.min(45, Math.ceil(progress1 * 45)));
      clockLabel = `${matchMinute}'`;
      clockPhase = 'FIRST_HALF';
    } else if (timeSec < secondHalfStartSec) {
      clockLabel = 'HT';
      clockPhase = 'HALFTIME';
      matchMinute = 45;
    } else if (timeSec >= fulltimeStartSec) {
      clockLabel = 'FT';
      clockPhase = 'FULLTIME';
      matchMinute = 90;
    } else {
      const progress2 = Math.min(1, (timeSec - secondHalfStartSec) / halfPlaySec);
      matchMinute = Math.max(46, Math.min(90, 45 + Math.ceil(progress2 * 45)));
      clockLabel = `${matchMinute}'`;
      if (matchMinute >= 85) {
        clockPhase = 'STOPPAGE';
      } else if (matchMinute >= 65) {
        clockPhase = 'LATE';
      } else {
        clockPhase = 'FIRST_HALF';
      }
    }

    // Respawn balls cleanly at kickoff spots when the 2nd half restarts
    if (timeSec >= secondHalfStartSec && !secondHalfRespawned) {
      secondHalfRespawned = true;
      goalPauseRemaining = 0;
      const respawned = spawnBalls();
      homeBall = respawned.home;
      awayBall = respawned.away;
    }

    // Decay ring pulse & celebration timer
    ringPulse = Math.max(0, ringPulse - dt * 2.8);
    if (goalCelebration !== null) {
      const currentCeleb: GoalCelebrationState = goalCelebration;
      const nextRem: number = currentCeleb.remainingSec - dt;
      goalCelebration =
        nextRem <= 0
          ? null
          : {
              team: currentCeleb.team,
              minute: currentCeleb.minute,
              remainingSec: nextRem,
              maxSec: currentCeleb.maxSec
            };
    }

    // Update particles
    for (let p = particles.length - 1; p >= 0; p--) {
      const part = particles[p];
      part.x += part.vx * dt;
      part.y += part.vy * dt;
      part.vx *= 0.96;
      part.vy = part.vy * 0.96 + 180 * dt;
      part.life -= dt;
      if (part.life <= 0) {
        particles.splice(p, 1);
      }
    }

    // Active play window (1st half and 2nd half, strictly paused during HT break)
    const isHalftime = timeSec >= halftimeStartSec && timeSec < secondHalfStartSec;
    const isPlaying =
      (timeSec >= kickoffReleaseSec && timeSec < halftimeStartSec) ||
      (timeSec >= secondHalfStartSec && timeSec < fulltimeStartSec);

    // Rotate goal net smoothly during active halves (stopped during kickoff, HT break, FT, and goal freeze)
    if (isPlaying && goalPauseRemaining <= 0) {
      const currentAngularSpeed =
        timeSec < halftimeStartSec ? firstHalfGoalAngularSpeed : -firstHalfGoalAngularSpeed;
      goalAngle += currentAngularSpeed * dt;
    }

    if (isPlaying) {
      if (goalPauseRemaining > 0) {
        goalPauseRemaining -= dt;
        if (goalPauseRemaining <= 0) {
          const respawned = spawnBalls();
          homeBall = respawned.home;
          awayBall = respawned.away;
        }
      } else {
        // Sub-step physics twice per frame for crisp, tunnel-free collisions
        const subSteps = 2;
        const subDt = dt / subSteps;
        let scoredThisFrame = false;

        for (let s = 0; s < subSteps && !scoredThisFrame; s++) {
          const balls = [homeBall, awayBall];

          // 1. Integrate gravity & position
          for (const b of balls) {
            b.vy += gravity * subDt;
            b.x += b.vx * subDt;
            b.y += b.vy * subDt;
          }

          // 2. Ball-to-ball elastic collision
          const dxB = awayBall.x - homeBall.x;
          const dyB = awayBall.y - homeBall.y;
          const distB = Math.hypot(dxB, dyB);
          const minDist = homeBall.radius + awayBall.radius;

          if (distB > 0 && distB < minDist) {
            const nx = dxB / distB;
            const ny = dyB / distB;
            const overlap = minDist - distB;

            homeBall.x -= nx * (overlap / 2 + 0.5);
            homeBall.y -= ny * (overlap / 2 + 0.5);
            awayBall.x += nx * (overlap / 2 + 0.5);
            awayBall.y += ny * (overlap / 2 + 0.5);

            const rvx = awayBall.vx - homeBall.vx;
            const rvy = awayBall.vy - homeBall.vy;
            const velAlongNormal = rvx * nx + rvy * ny;

            if (velAlongNormal < 0) {
              const restitution = 1.04;
              const impulse = -(1 + restitution) * velAlongNormal * 0.5;
              homeBall.vx -= impulse * nx;
              homeBall.vy -= impulse * ny;
              awayBall.vx += impulse * nx;
              awayBall.vy += impulse * ny;

              clampSpeed(homeBall);
              clampSpeed(awayBall);

              const contactX = homeBall.x + nx * homeBall.radius;
              const contactY = homeBall.y + ny * homeBall.radius;
              spawnSparks(contactX, contactY, 10, ['#ffffff', '#38bdf8', '#facc15', '#c084fc']);

              if (timeSec - lastBallHitAudioTime > 0.06) {
                audioEvents.push({ timeSec, type: 'ballHit', intensity: Math.min(1, Math.abs(velAlongNormal) / 700) });
                lastBallHitAudioTime = timeSec;
              }
            }
          }

          // 3. Arena ring wall collisions, goalpost bounces & full-ball-over-the-line goal detection
          const cosG = Math.cos(goalAngle);
          const sinG = Math.sin(goalAngle);

          for (const b of balls) {
            const rx = b.x - arenaCenter.x;
            const ry = b.y - arenaCenter.y;
            const distFromCenter = Math.hypot(rx, ry);
            const maxDist = arenaRadius - b.radius;

            // Transform ball position into rotating goal's local coordinates:
            // lx > arenaRadius means past the goal line into the net; ly is lateral offset from goal center
            const lx = rx * cosG + ry * sinG;
            const ly = -rx * sinG + ry * cosG;

            const isAlignedWithGoalMouth =
              lx > arenaRadius - b.radius * 1.15 &&
              Math.abs(ly) <= goalHalfWidth - b.radius * 0.85;

            if (isAlignedWithGoalMouth) {
              // Keep ball within the side nets as it travels into the goal
              const maxSideLy = goalHalfWidth - b.radius;
              if (Math.abs(ly) > maxSideLy && lx > arenaRadius - b.radius * 0.4) {
                const clampedLy = Math.sign(ly) * maxSideLy;
                const newRx = lx * cosG - clampedLy * sinG;
                const newRy = lx * sinG + clampedLy * cosG;
                b.x = arenaCenter.x + newRx;
                b.y = arenaCenter.y + newRy;

                // Reflect lateral velocity off the side net
                const vLx = b.vx * cosG + b.vy * sinG;
                const vLy = -b.vx * sinG + b.vy * cosG;
                const nextVLy = -vLy * 0.5;
                b.vx = vLx * cosG - nextVLy * sinG;
                b.vy = vLx * sinG + nextVLy * cosG;
              }

              // GOAL only when the ENTIRE ball has crossed completely inside the goal post!
              // Goal line is at lx = arenaRadius; whole ball is inside when lx >= arenaRadius + b.radius
              if (lx >= arenaRadius + b.radius * 0.98) {
                // Clamp cleanly inside the back of the net
                const finalLx = Math.min(lx, arenaRadius + goalNetDepth - b.radius);
                const finalLy = Math.max(-maxSideLy, Math.min(maxSideLy, ly));
                b.x = arenaCenter.x + (finalLx * cosG - finalLy * sinG);
                b.y = arenaCenter.y + (finalLx * sinG + finalLy * cosG);
                b.vx = 0;
                b.vy = 0;

                if (b.team === 'home') homeScore++;
                else awayScore++;

                const goalX = arenaCenter.x + Math.cos(goalAngle) * (arenaRadius + b.radius);
                const goalY = arenaCenter.y + Math.sin(goalAngle) * (arenaRadius + b.radius);
                const homeClr = options.homeTeamColor || '#38bdf8';
                const awayClr = options.awayTeamColor || '#facc15';
                const burstColors =
                  b.team === 'home'
                    ? [homeClr, '#22c55e', '#facc15', '#ffffff']
                    : [awayClr, '#f43f5e', '#facc15', '#ffffff'];

                spawnSparks(goalX, goalY, 44, burstColors, 1.55);
                ringPulse = 1.0;
                goalPauseRemaining = 0.85;
                goalCelebration = {
                  team: b.team,
                  minute: Math.max(1, matchMinute),
                  remainingSec: 1.5,
                  maxSec: 1.5
                };

                audioEvents.push({ timeSec, type: 'goal', team: b.team });
                goalMinutes.push({
                  team: b.team,
                  minute: Math.max(1, matchMinute),
                  timeSec
                });

                scoredThisFrame = true;
                break;
              }

              // Ball is partially inside the goal mouth — let it keep moving until fully in or bounced out
              continue;
            }

            // Not aligned inside goal mouth -> bounce off circular arena ring or goalposts
            if (distFromCenter >= maxDist) {
              const nx = rx / (distFromCenter || 1);
              const ny = ry / (distFromCenter || 1);
              b.x = arenaCenter.x + nx * maxDist;
              b.y = arenaCenter.y + ny * maxDist;

              const dot = b.vx * nx + b.vy * ny;
              if (dot > 0) {
                const restitution = 1.02;
                b.vx -= (1 + restitution) * dot * nx;
                b.vy -= (1 + restitution) * dot * ny;

                // Small tangential jitter keeps trajectories lively and unpredictable
                const tx = -ny;
                const ty = nx;
                const jitter = (rand() - 0.5) * 90;
                b.vx += tx * jitter;
                b.vy += ty * jitter;

                clampSpeed(b);
                ringPulse = Math.max(ringPulse, 0.35);

                const wallX = arenaCenter.x + nx * arenaRadius;
                const wallY = arenaCenter.y + ny * arenaRadius;
                spawnSparks(wallX, wallY, 6, ['#c084fc', '#a855f7', '#ffffff'], 0.8);

                if (timeSec - lastBounceAudioTime > 0.05) {
                  audioEvents.push({ timeSec, type: 'bounce', intensity: Math.min(1, dot / 650) });
                  lastBounceAudioTime = timeSec;
                }
              }
            }
          }
        }

        // Update glowing comet trails
        for (const b of [homeBall, awayBall]) {
          b.trail.push({ x: b.x, y: b.y });
          if (b.trail.length > trailLength) {
            b.trail.shift();
          }
        }
      }
    } else if (isHalftime || timeSec >= fulltimeStartSec) {
      // Gentle slow-motion stop during Half-Time break or after Full-Time whistle
      for (const b of [homeBall, awayBall]) {
        b.vx *= 0.92;
        b.vy *= 0.92;
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        const rx = b.x - arenaCenter.x;
        const ry = b.y - arenaCenter.y;
        const d = Math.hypot(rx, ry);
        const maxD = arenaRadius - b.radius;
        if (d > maxD) {
          b.x = arenaCenter.x + (rx / d) * maxD;
          b.y = arenaCenter.y + (ry / d) * maxD;
        }
        if (b.trail.length > 0) b.trail.shift();
      }
    }

    frames.push({
      frameIndex: f,
      timeSec,
      clockLabel,
      clockPhase,
      matchMinute,
      homeScore,
      awayScore,
      homeGoalMinutes: goalMinutes.filter((g) => g.team === 'home').map((g) => g.minute),
      awayGoalMinutes: goalMinutes.filter((g) => g.team === 'away').map((g) => g.minute),
      goalAngle,
      goalHalfAngle,
      ringPulse,
      homeBall: {
        x: homeBall.x,
        y: homeBall.y,
        radius: homeBall.radius,
        trail: homeBall.trail.map((pt) => ({ ...pt }))
      },
      awayBall: {
        x: awayBall.x,
        y: awayBall.y,
        radius: awayBall.radius,
        trail: awayBall.trail.map((pt) => ({ ...pt }))
      },
      particles: particles.map((p) => ({ ...p })),
      goalCelebration: goalCelebration ? { ...goalCelebration } : null
    });
  }

  return {
    width,
    height,
    fps,
    durationSeconds,
    arenaCenter,
    arenaRadius,
    goalNetDepth,
    homeScore,
    awayScore,
    frames,
    audioEvents,
    goalMinutes
  };
}
