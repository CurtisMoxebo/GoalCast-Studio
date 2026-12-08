import path from 'path';
import fs from 'fs';
import os from 'os';
import { spawn } from 'child_process';
import ffmpeg from 'fluent-ffmpeg';
import { createCanvas, loadImage, Image as CanvasImage, SKRSContext2D } from '@napi-rs/canvas';
import { teamLogoService } from '../teamLogoService';
import { VideoComposerResult } from '../videoComposer';
import {
  runMatchPhysicsSimulation,
  SimulationAudioEvent,
  SimulationFrameSnapshot
} from '../simulation/matchPhysicsEngine';
import {
  IVideoPipeline,
  SimulationVideoRenderInput,
  VideoValidationError
} from './videoTypes';

let ffmpegBinaryPath = 'ffmpeg';
try {
  const ffmpegInstaller = require('@ffmpeg-installer/ffmpeg');
  const ffprobeInstaller = require('@ffprobe-installer/ffprobe');
  if (ffmpegInstaller?.path) {
    ffmpegBinaryPath = ffmpegInstaller.path;
    ffmpeg.setFfmpegPath(ffmpegInstaller.path);
  }
  if (ffprobeInstaller?.path) {
    ffmpeg.setFfprobePath(ffprobeInstaller.path);
  }
} catch (e) {
  console.warn('[SimulationVideoPipeline] Could not set ffmpeg binary from installer package:', e);
}

/**
 * Synthesizes a 44.1kHz stereo 16-bit PCM WAV track containing all timestamped
 * match simulation SFX (referee whistles, neon wall bounces, ball collisions, and goal roars).
 */
function synthesizeSimulationAudioWav(
  events: SimulationAudioEvent[],
  durationSeconds: number,
  outputPath: string,
  includeSynthesizedGoalSfx = true
): void {
  const sampleRate = 44100;
  const numSamples = Math.ceil(durationSeconds * sampleRate);
  const mixL = new Float32Array(numSamples);
  const mixR = new Float32Array(numSamples);

  const addSample = (idx: number, left: number, right: number) => {
    if (idx >= 0 && idx < numSamples) {
      mixL[idx] += left;
      mixR[idx] += right;
    }
  };

  const addWhistle = (startSec: number, durSec: number, gain = 0.28) => {
    const startIdx = Math.floor(startSec * sampleRate);
    const len = Math.floor(durSec * sampleRate);
    for (let i = 0; i < len; i++) {
      const t = i / sampleRate;
      const env =
        Math.min(1, t / 0.02) * Math.min(1, Math.max(0, (durSec - t) / 0.04));
      const trill = 0.8 + 0.2 * Math.sin(2 * Math.PI * 36 * t);
      const wave =
        Math.sin(2 * Math.PI * 2780 * t) * 0.65 +
        Math.sin(2 * Math.PI * 3020 * t) * 0.35;
      const s = wave * trill * env * gain;
      addSample(startIdx + i, s, s);
    }
  };

  for (const ev of events) {
    const startIdx = Math.floor(ev.timeSec * sampleRate);

    if (ev.type === 'kickoff') {
      addWhistle(ev.timeSec, 0.38, 0.3);
    } else if (ev.type === 'halftime') {
      addWhistle(ev.timeSec, 0.45, 0.3);
    } else if (ev.type === 'fulltime') {
      addWhistle(ev.timeSec, 0.22, 0.28);
      addWhistle(ev.timeSec + 0.32, 0.22, 0.28);
      addWhistle(ev.timeSec + 0.64, 0.62, 0.32);
    } else if (ev.type === 'bounce') {
      const dur = 0.075;
      const len = Math.floor(dur * sampleRate);
      const gain = 0.22 * (0.55 + 0.45 * (ev.intensity ?? 0.7));
      for (let i = 0; i < len; i++) {
        const t = i / sampleRate;
        const env = Math.exp(-t * 42);
        const freq = 210 + 190 * (1 - t / dur);
        const s = Math.sin(2 * Math.PI * freq * t) * env * gain;
        addSample(startIdx + i, s, s);
      }
    } else if (ev.type === 'ballHit') {
      const dur = 0.065;
      const len = Math.floor(dur * sampleRate);
      const gain = 0.26 * (0.55 + 0.45 * (ev.intensity ?? 0.8));
      for (let i = 0; i < len; i++) {
        const t = i / sampleRate;
        const env = Math.exp(-t * 50);
        const freq = 480 - 220 * (t / dur);
        const s =
          (Math.sin(2 * Math.PI * freq * t) * 0.7 +
            Math.sin(2 * Math.PI * freq * 1.9 * t) * 0.3) *
          env *
          gain;
        addSample(startIdx + i, s, s);
      }
    } else if (ev.type === 'goal' && includeSynthesizedGoalSfx) {
      // Celebratory stadium goal horn + chord + crowd cheer burst
      const dur = 1.25;
      const len = Math.floor(dur * sampleRate);
      let noiseState = (startIdx + 1337) >>> 0;
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / sampleRate;
        const hornEnv =
          Math.min(1, t / 0.03) * Math.exp(-Math.max(0, t - 0.15) * 2.4);
        const horn =
          (Math.sin(2 * Math.PI * 261.63 * t) * 0.45 +
            Math.sin(2 * Math.PI * 329.63 * t) * 0.3 +
            Math.sin(2 * Math.PI * 392.0 * t) * 0.25) *
          hornEnv *
          0.32;

        // Filtered crowd cheer noise
        noiseState = (Math.imul(noiseState, 1664525) + 1013904223) >>> 0;
        const white = (noiseState / 4294967296) * 2 - 1;
        lp = lp * 0.82 + white * 0.18;
        const crowdEnv =
          Math.min(1, t / 0.08) * Math.min(1, Math.max(0, (dur - t) / 0.45));
        const crowd = lp * crowdEnv * 0.28;

        addSample(startIdx + i, horn + crowd, horn + crowd * 0.95);
      }
    }
  }

  // Soft-clip and encode stereo 16-bit PCM WAV
  const dataBytes = numSamples * 4;
  const wav = Buffer.alloc(44 + dataBytes);

  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + dataBytes, 4);
  wav.write('WAVE', 8);
  wav.write('fmt ', 12);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); // PCM
  wav.writeUInt16LE(2, 22); // Stereo
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 4, 28);
  wav.writeUInt16LE(4, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(dataBytes, 40);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const l = Math.max(-1, Math.min(1, Math.tanh(mixL[i])));
    const r = Math.max(-1, Math.min(1, Math.tanh(mixR[i])));
    wav.writeInt16LE(Math.round(l * 32767), offset);
    wav.writeInt16LE(Math.round(r * 32767), offset + 2);
    offset += 4;
  }

  fs.writeFileSync(outputPath, wav);
}

export class SimulationVideoPipeline implements IVideoPipeline<SimulationVideoRenderInput> {
  public readonly type = 'SIMULATION' as const;

  public validate(input: SimulationVideoRenderInput): void {
    if (!input.homeTeam || !input.homeTeam.trim()) {
      throw new VideoValidationError('homeTeam is required for match simulation video.');
    }
    if (!input.awayTeam || !input.awayTeam.trim()) {
      throw new VideoValidationError('awayTeam is required for match simulation video.');
    }
  }

  private async loadTeamCrestImage(
    teamName: string,
    logoUrl?: string
  ): Promise<CanvasImage | null> {
    try {
      const dataUri = await teamLogoService.getLogoDataUri(teamName, logoUrl, 160);
      if (dataUri) {
        return await loadImage(dataUri);
      }
    } catch (err) {
      console.warn(`[SimulationVideoPipeline] Could not load crest for ${teamName}:`, err);
    }
    return null;
  }

  /**
   * Resolves the bundled stadium background image across both tsx dev (src/) and compiled dist/.
   */
  private resolveStadiumBackgroundPath(): string | null {
    const candidates = [
      path.resolve(__dirname, '../../../../assets/simulation_stadium_bg.jpg'),
      path.resolve(process.cwd(), 'assets/simulation_stadium_bg.jpg'),
      path.resolve(process.cwd(), 'backend/assets/simulation_stadium_bg.jpg')
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) return p;
    }
    return null;
  }

  /**
   * Resolves the bundled stadium crowd ambient audio across both tsx dev (src/) and compiled dist/.
   */
  private resolveStadiumCrowdAudioPath(): string | null {
    const candidates = [
      path.resolve(__dirname, '../../../../assets/simulation_stadium_crowd.mp3'),
      path.resolve(process.cwd(), 'assets/simulation_stadium_crowd.mp3'),
      path.resolve(process.cwd(), 'backend/assets/simulation_stadium_crowd.mp3')
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) return p;
    }
    return null;
  }

  /**
   * Resolves the bundled stadium goal roar SFX across both tsx dev (src/) and compiled dist/.
   */
  private resolveGoalRoarAudioPath(): string | null {
    const candidates = [
      path.resolve(__dirname, '../../../../assets/simulation_goal_roar.mp3'),
      path.resolve(process.cwd(), 'assets/simulation_goal_roar.mp3'),
      path.resolve(process.cwd(), 'backend/assets/simulation_goal_roar.mp3')
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) return p;
    }
    return null;
  }

  /**
   * Pre-renders the stadium background image (cover-cropped to 720x1280 with a subtle dark scrim
   * so the scoreboard, neon ring, and league title pop cleanly), falling back to a spotlight gradient.
   */
  private async createBackgroundCanvas(width: number, height: number) {
    const bgCanvas = createCanvas(width, height);
    const ctx = bgCanvas.getContext('2d');

    const bgPath = this.resolveStadiumBackgroundPath();
    if (bgPath) {
      try {
        const bgImg = await loadImage(bgPath);
        const imgAspect = bgImg.width / bgImg.height;
        const canvasAspect = width / height;
        let drawW = width;
        let drawH = height;
        let offsetX = 0;
        let offsetY = 0;

        if (imgAspect > canvasAspect) {
          drawH = height;
          drawW = height * imgAspect;
          offsetX = (width - drawW) / 2;
        } else {
          drawW = width;
          drawH = width / imgAspect;
          offsetY = (height - drawH) / 2;
        }

        ctx.drawImage(bgImg, offsetX, offsetY, drawW, drawH);

        // Subtle dark gradient scrim at top & bottom for HUD/league text readability
        const scrim = ctx.createLinearGradient(0, 0, 0, height);
        scrim.addColorStop(0, 'rgba(5, 7, 24, 0.58)');
        scrim.addColorStop(0.24, 'rgba(5, 7, 24, 0.22)');
        scrim.addColorStop(0.76, 'rgba(5, 7, 24, 0.25)');
        scrim.addColorStop(1, 'rgba(5, 7, 24, 0.65)');
        ctx.fillStyle = scrim;
        ctx.fillRect(0, 0, width, height);

        return bgCanvas;
      } catch (err) {
        console.warn('[SimulationVideoPipeline] Failed to load stadium background image:', err);
      }
    }

    const grad = ctx.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0, '#070924');
    grad.addColorStop(0.5, '#0b0b28');
    grad.addColorStop(1, '#050516');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    return bgCanvas;
  }

  private drawCrestOrInitials(
    ctx: SKRSContext2D,
    img: CanvasImage | null,
    teamName: string,
    cx: number,
    cy: number,
    size: number,
    fallbackColor: string
  ) {
    if (img) {
      ctx.drawImage(img, cx - size / 2, cy - size / 2, size, size);
      return;
    }
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.46, 0, Math.PI * 2);
    ctx.fillStyle = fallbackColor;
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = `900 ${Math.round(size * 0.36)}px Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText((teamName || 'FC').slice(0, 2).toUpperCase(), cx, cy + 2);
    ctx.restore();
  }

  private formatGameDateDisplay(dateStr: string): string {
    try {
      const clean = (dateStr || '').slice(0, 10);
      const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      const d = m
        ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
        : new Date(dateStr);
      if (isNaN(d.getTime())) return dateStr;
      const weekday = d.toLocaleDateString('en-US', { weekday: 'long' });
      const month = d.toLocaleDateString('en-US', { month: 'short' });
      const day = d.getDate();
      const year = d.getFullYear();
      const ordinal =
        day > 3 && day < 21
          ? 'th'
          : day % 10 === 1
            ? 'st'
            : day % 10 === 2
              ? 'nd'
              : day % 10 === 3
                ? 'rd'
                : 'th';
      return `${weekday} ${day}${ordinal} ${month} ${year}`;
    } catch {
      return dateStr;
    }
  }

  private hexToRgbTriplet(hex: string, fallback: string): string {
    const cleaned = (hex || '').replace(/^#/, '').trim();
    if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
      const r = parseInt(cleaned.slice(0, 2), 16);
      const g = parseInt(cleaned.slice(2, 4), 16);
      const b = parseInt(cleaned.slice(4, 6), 16);
      return `${r}, ${g}, ${b}`;
    }
    return fallback;
  }

  private resolveTeamColor(hex?: string, fallback = '#38bdf8'): string {
    const cleaned = (hex || '').replace(/^#/, '').trim();
    if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
      return `#${cleaned.toLowerCase()}`;
    }
    return fallback;
  }

  private drawFrame(
    ctx: SKRSContext2D,
    bgCanvas: any,
    frame: SimulationFrameSnapshot,
    params: {
      width: number;
      height: number;
      arenaCenter: { x: number; y: number };
      arenaRadius: number;
      goalNetDepth: number;
      homeTeam: string;
      awayTeam: string;
      homeColor: string;
      awayColor: string;
      competition: string;
      gameDateLabel: string;
      homeImg: CanvasImage | null;
      awayImg: CanvasImage | null;
      compImg: CanvasImage | null;
    }
  ) {
    const { width, height, arenaCenter, arenaRadius } = params;

    // Camera vibration / screen-shake effect on goal impact (decays smoothly over 0.55s)
    let shakeX = 0;
    let shakeY = 0;
    if (frame.goalCelebration) {
      const elapsed = frame.goalCelebration.maxSec - frame.goalCelebration.remainingSec;
      const shakeDur = 0.55;
      if (elapsed >= 0 && elapsed < shakeDur) {
        const decay = Math.pow(1 - elapsed / shakeDur, 1.8);
        const amp = 18 * decay;
        shakeX = Math.sin(elapsed * 95) * amp;
        shakeY = Math.cos(elapsed * 118) * amp * 0.85;
      }
    }

    ctx.fillStyle = '#050516';
    ctx.fillRect(0, 0, width, height);

    ctx.save();
    if (shakeX !== 0 || shakeY !== 0) {
      ctx.translate(shakeX, shakeY);
    }

    // 1. Background
    ctx.drawImage(bgCanvas, 0, 0);

    // 2. Top Scoreboard HUD (Team Crests, Scores, Match Clock, and Full-Time Winner Effect)
    const hudY = 122;
    const isFullTime = frame.clockPhase === 'FULLTIME';
    const winnerTeam: 'home' | 'away' | null =
      isFullTime && frame.homeScore !== frame.awayScore
        ? frame.homeScore > frame.awayScore
          ? 'home'
          : 'away'
        : null;

    const drawWinnerHalo = (cx: number, cy: number) => {
      const pulse = 0.5 + 0.5 * Math.sin(frame.timeSec * 8);
      ctx.save();
      ctx.translate(cx, cy);

      // Radial golden glow behind winning crest
      const aura = ctx.createRadialGradient(0, 0, 26, 0, 0, 108 + pulse * 14);
      aura.addColorStop(0, 'rgba(250, 204, 21, 0.72)');
      aura.addColorStop(0.55, 'rgba(245, 158, 11, 0.32)');
      aura.addColorStop(1, 'rgba(245, 158, 11, 0)');
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(0, 0, 108 + pulse * 14, 0, Math.PI * 2);
      ctx.fill();

      // Rotating golden light rays
      ctx.save();
      ctx.rotate(frame.timeSec * 1.4);
      const rayCount = 12;
      for (let r = 0; r < rayCount; r++) {
        ctx.rotate((Math.PI * 2) / rayCount);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(-9, -102 - pulse * 10);
        ctx.lineTo(9, -102 - pulse * 10);
        ctx.closePath();
        ctx.fillStyle = 'rgba(254, 240, 138, 0.24)';
        ctx.fill();
      }
      ctx.restore();

      // Pulsing glowing gold border ring around winning crest
      ctx.beginPath();
      ctx.arc(0, 0, 78 + pulse * 4, 0, Math.PI * 2);
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 5;
      ctx.shadowColor = '#facc15';
      ctx.shadowBlur = 22;
      ctx.stroke();

      // Outer dashed spinning golden ring
      ctx.save();
      ctx.rotate(-frame.timeSec * 2.2);
      ctx.setLineDash([14, 12]);
      ctx.beginPath();
      ctx.arc(0, 0, 90 + pulse * 4, 0, Math.PI * 2);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.5;
      ctx.shadowColor = '#fde047';
      ctx.shadowBlur = 12;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      // Golden crown/winner pill right above the winning crest (keeps goal minutes below clear)
      ctx.shadowColor = '#000000';
      ctx.shadowBlur = 8;
      ctx.fillStyle = '#facc15';
      ctx.beginPath();
      ctx.roundRect(-50, -96, 100, 26, 13);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#0f172a';
      ctx.font = '900 16px Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('WINNER', 0, -82);

      ctx.restore();
    };

    if (winnerTeam === 'home') {
      drawWinnerHalo(135, hudY);
    } else if (winnerTeam === 'away') {
      drawWinnerHalo(width - 135, hudY);
    }

    ctx.save();
    if (winnerTeam === 'away') ctx.globalAlpha = 0.5;
    this.drawCrestOrInitials(
      ctx,
      params.homeImg,
      params.homeTeam,
      135,
      hudY,
      winnerTeam === 'home' ? 148 : 136,
      '#0284c7'
    );
    ctx.restore();

    ctx.save();
    if (winnerTeam === 'home') ctx.globalAlpha = 0.5;
    this.drawCrestOrInitials(
      ctx,
      params.awayImg,
      params.awayTeam,
      width - 135,
      hudY,
      winnerTeam === 'away' ? 148 : 136,
      '#dc2626'
    );
    ctx.restore();

    // Goal minutes scored underneath each team's logo (e.g. "⚽ 14', 62'")
    const drawTeamGoalMinutes = (minutes: number[], cx: number) => {
      if (!minutes || minutes.length === 0) return;
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.font = '800 20px Arial, sans-serif';
      ctx.fillStyle = '#f8fafc';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
      ctx.shadowBlur = 8;

      const formatted = minutes.map((m) => `${m}'`);
      const perLine = 3;
      for (let row = 0; row < formatted.length; row += perLine) {
        const chunk = formatted.slice(row, row + perLine).join(', ');
        const prefix = row === 0 ? '⚽ ' : '';
        ctx.fillText(`${prefix}${chunk}`, cx, hudY + 78 + (row / perLine) * 24);
      }
      ctx.restore();
    };

    drawTeamGoalMinutes(frame.homeGoalMinutes, 135);
    drawTeamGoalMinutes(frame.awayGoalMinutes, width - 135);

    // Scores
    ctx.save();
    ctx.font = '900 66px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
    ctx.shadowBlur = 10;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(String(frame.homeScore), 252, hudY + 4);
    ctx.fillText(String(frame.awayScore), width - 252, hudY + 4);

    // Match Clock (white -> amber at HT & 65'+ -> red at 85'+/FT)
    let clockColor = '#ffffff';
    if (frame.clockPhase === 'HALFTIME' || frame.clockPhase === 'LATE') clockColor = '#f97316';
    else if (frame.clockPhase === 'STOPPAGE' || frame.clockPhase === 'FULLTIME') clockColor = '#ef4444';
    ctx.fillStyle = clockColor;
    ctx.font = '900 34px Arial, sans-serif';
    ctx.fillText(frame.clockLabel, width / 2, hudY + 4);
    ctx.restore();

    // 2b. Green Football Pitch Interior inside the Arena Ring (with white halfway line & center circle)
    ctx.save();
    ctx.beginPath();
    ctx.arc(arenaCenter.x, arenaCenter.y, arenaRadius - 3, 0, Math.PI * 2);
    ctx.clip();

    // Rich stadium turf green base gradient
    const pitchGrad = ctx.createRadialGradient(
      arenaCenter.x,
      arenaCenter.y,
      20,
      arenaCenter.x,
      arenaCenter.y,
      arenaRadius
    );
    pitchGrad.addColorStop(0, '#16a34a');
    pitchGrad.addColorStop(0.65, '#15803d');
    pitchGrad.addColorStop(1, '#14532d');
    ctx.fillStyle = pitchGrad;
    ctx.fillRect(
      arenaCenter.x - arenaRadius,
      arenaCenter.y - arenaRadius,
      arenaRadius * 2,
      arenaRadius * 2
    );

    // Subtle mowed stadium turf stripes
    const stripeCount = 9;
    const stripeW = (arenaRadius * 2) / stripeCount;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
    for (let s = 0; s < stripeCount; s += 2) {
      ctx.fillRect(
        arenaCenter.x - arenaRadius + s * stripeW,
        arenaCenter.y - arenaRadius,
        stripeW,
        arenaRadius * 2
      );
    }

    // White pitch markings: halfway line perpendicular to goal-post axis + center circle + kickoff spot
    ctx.save();
    ctx.translate(arenaCenter.x, arenaCenter.y);
    ctx.rotate(frame.goalAngle + Math.PI / 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.lineWidth = 4;

    // White halfway line across the middle
    ctx.beginPath();
    ctx.moveTo(-arenaRadius, 0);
    ctx.lineTo(arenaRadius, 0);
    ctx.stroke();

    // White center circle
    ctx.beginPath();
    ctx.arc(0, 0, Math.round(arenaRadius * 0.27), 0, Math.PI * 2);
    ctx.stroke();

    // White center spot
    ctx.beginPath();
    ctx.arc(0, 0, 7, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.fill();
    ctx.restore();

    ctx.restore();

    // 3. Glowing Neon Circular Arena Ring (2 arcs leaving opposite openings for Home & Away goal posts)
    const hGapStart = frame.goalAngle - frame.goalHalfAngle;
    const hGapEnd = frame.goalAngle + frame.goalHalfAngle;
    const aGapStart = frame.awayGoalAngle - frame.goalHalfAngle;
    const aGapEnd = frame.awayGoalAngle + frame.goalHalfAngle;
    const pulseBoost = frame.ringPulse * 12;

    const strokeDualRingArcs = () => {
      ctx.beginPath();
      ctx.arc(arenaCenter.x, arenaCenter.y, arenaRadius, hGapEnd, aGapStart);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(arenaCenter.x, arenaCenter.y, arenaRadius, aGapEnd, hGapStart + Math.PI * 2);
      ctx.stroke();
    };

    ctx.save();
    // Outer neon bloom
    ctx.strokeStyle = frame.goalCelebration
      ? 'rgba(250, 204, 21, 0.75)'
      : 'rgba(168, 85, 247, 0.55)';
    ctx.lineWidth = 18 + pulseBoost;
    ctx.shadowColor = frame.goalCelebration ? '#facc15' : '#a855f7';
    ctx.shadowBlur = 28 + pulseBoost;
    strokeDualRingArcs();

    // Inner vibrant neon purple/magenta core
    ctx.strokeStyle = frame.goalCelebration ? '#fef08a' : '#d8b4fe';
    ctx.lineWidth = 7;
    ctx.shadowBlur = 12;
    strokeDualRingArcs();

    // Subtle glowing arc segments along ring
    ctx.setLineDash([28, 22]);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.shadowBlur = 0;
    strokeDualRingArcs();
    ctx.setLineDash([]);
    ctx.restore();

    // 4. Two Opposite Rotating Goal Nets (Home Team Goal at goalAngle, Away Team Goal at awayGoalAngle)
    const drawTeamGoalNet = (
      angle: number,
      teamColor: string,
      teamImg: CanvasImage | null,
      teamName: string
    ) => {
      ctx.save();
      ctx.translate(arenaCenter.x, arenaCenter.y);
      ctx.rotate(angle);

      const netWidth = Math.round(arenaRadius * frame.goalHalfAngle * 2.05);
      const netDepth = params.goalNetDepth;
      const netX = arenaRadius - 4;
      const netY = -netWidth / 2;

      // Net interior tinted with the defending team's club color
      const rgb = this.hexToRgbTriplet(teamColor, '56, 189, 248');
      ctx.fillStyle = `rgba(${rgb}, 0.28)`;
      ctx.fillRect(netX, netY, netDepth, netWidth);

      // Cross-hatched mesh lines
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.45)';
      ctx.lineWidth = 1.5;
      for (let x = netX + 9; x < netX + netDepth; x += 9) {
        ctx.beginPath();
        ctx.moveTo(x, netY);
        ctx.lineTo(x, netY + netWidth);
        ctx.stroke();
      }
      for (let y = netY + 9; y < netY + netWidth; y += 9) {
        ctx.beginPath();
        ctx.moveTo(netX, y);
        ctx.lineTo(netX + netDepth, y);
        ctx.stroke();
      }

      // Defending team's crest centered cleanly inside the goal net (rotated upright)
      ctx.save();
      ctx.translate(netX + netDepth * 0.52, 0);
      ctx.rotate(-angle);
      ctx.globalAlpha = 0.9;
      this.drawCrestOrInitials(ctx, teamImg, teamName, 0, 0, 48, teamColor);
      ctx.restore();

      // Team-colored glowing goalposts (U-shape open toward arena center)
      ctx.strokeStyle = teamColor;
      ctx.lineWidth = 8;
      ctx.lineJoin = 'round';
      ctx.shadowColor = teamColor;
      ctx.shadowBlur = 16;
      ctx.beginPath();
      ctx.moveTo(netX, netY);
      ctx.lineTo(netX + netDepth, netY);
      ctx.lineTo(netX + netDepth, netY + netWidth);
      ctx.lineTo(netX, netY + netWidth);
      ctx.stroke();

      // Crisp white inner highlight on posts
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.5;
      ctx.shadowBlur = 0;
      ctx.stroke();
      ctx.restore();
    };

    drawTeamGoalNet(frame.goalAngle, params.homeColor, params.homeImg, params.homeTeam);
    drawTeamGoalNet(frame.awayGoalAngle, params.awayColor, params.awayImg, params.awayTeam);

    // 5. Glowing Motion Trail for the Single Football
    const drawTrail = (trail: { x: number; y: number }[], rgb: string) => {
      if (trail.length < 2) return;
      ctx.save();
      ctx.lineCap = 'round';
      for (let i = 1; i < trail.length; i++) {
        const t = i / trail.length;
        ctx.beginPath();
        ctx.moveTo(trail[i - 1].x, trail[i - 1].y);
        ctx.lineTo(trail[i].x, trail[i].y);
        ctx.strokeStyle = `rgba(${rgb}, ${(t * 0.78).toFixed(3)})`;
        ctx.lineWidth = Math.max(1.5, t * 14);
        ctx.stroke();
      }
      ctx.restore();
    };

    drawTrail(frame.ball.trail, '255, 255, 255');

    // 6. Impact & Goal Spark Particles
    ctx.save();
    for (const p of frame.particles) {
      const alpha = Math.max(0, Math.min(1, p.life / p.maxLife));
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * alpha + 1, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    // 7. Single Spinning Classic Football
    const drawSoccerBall = (ball: { x: number; y: number; radius: number; angle: number }) => {
      ctx.save();
      ctx.translate(ball.x, ball.y);

      // Outer white glow
      ctx.shadowColor = '#ffffff';
      ctx.shadowBlur = 18;
      ctx.beginPath();
      ctx.arc(0, 0, ball.radius, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.shadowBlur = 0;

      // Subtle 3D spherical shading
      ctx.beginPath();
      ctx.arc(0, 0, ball.radius, 0, Math.PI * 2);
      ctx.clip();
      const sphereGrad = ctx.createRadialGradient(
        -ball.radius * 0.3,
        -ball.radius * 0.3,
        ball.radius * 0.1,
        0,
        0,
        ball.radius
      );
      sphereGrad.addColorStop(0, '#ffffff');
      sphereGrad.addColorStop(0.75, '#e2e8f0');
      sphereGrad.addColorStop(1, '#94a3b8');
      ctx.fillStyle = sphereGrad;
      ctx.fillRect(-ball.radius, -ball.radius, ball.radius * 2, ball.radius * 2);

      // Rotating soccer ball pentagon pattern
      ctx.rotate(ball.angle);
      const drawPentagon = (px: number, py: number, r: number) => {
        ctx.beginPath();
        for (let k = 0; k < 5; k++) {
          const a = (k * Math.PI * 2) / 5 - Math.PI / 2;
          const vx = px + Math.cos(a) * r;
          const vy = py + Math.sin(a) * r;
          if (k === 0) ctx.moveTo(vx, vy);
          else ctx.lineTo(vx, vy);
        }
        ctx.closePath();
        ctx.fillStyle = '#0f172a';
        ctx.fill();
      };

      const centerR = ball.radius * 0.36;
      drawPentagon(0, 0, centerR);

      // 5 outer pentagons + seam lines
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 2;
      for (let k = 0; k < 5; k++) {
        const a = (k * Math.PI * 2) / 5 - Math.PI / 2;
        const ox = Math.cos(a) * ball.radius * 0.92;
        const oy = Math.sin(a) * ball.radius * 0.92;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * centerR, Math.sin(a) * centerR);
        ctx.lineTo(ox, oy);
        ctx.stroke();
        drawPentagon(ox, oy, ball.radius * 0.32);
      }

      // Crisp ball rim
      ctx.beginPath();
      ctx.arc(0, 0, ball.radius - 1, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      ctx.restore();
    };

    drawSoccerBall(frame.ball);

    // 8. Goal Celebration Banner, Half-Time Banner, OR Full-Time Winner Banner
    // Positioned halfway between the teams section (hudY + 68) and the top of the arena ring
    const bannerMidY = Math.round((hudY + 68 + (arenaCenter.y - arenaRadius)) / 2);

    if (frame.goalCelebration) {
      const progress = 1 - frame.goalCelebration.remainingSec / frame.goalCelebration.maxSec;
      const alpha = progress < 0.15 ? progress / 0.15 : Math.min(1, frame.goalCelebration.remainingSec / 0.35);
      const scorer =
        frame.goalCelebration.team === 'home' ? params.homeTeam : params.awayTeam;
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = '#facc15';
      ctx.shadowBlur = 24;
      ctx.fillStyle = '#fef08a';
      ctx.font = '900 60px Arial, sans-serif';
      ctx.fillText('GOAL!', width / 2, bannerMidY - 18);
      ctx.shadowBlur = 10;
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 26px Arial, sans-serif';
      ctx.fillText(
        `${scorer.toUpperCase()}  •  ${frame.goalCelebration.minute}'`,
        width / 2,
        bannerMidY + 28
      );
      ctx.restore();
    } else if (frame.clockPhase === 'HALFTIME') {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = '#f97316';
      ctx.shadowBlur = 18;
      ctx.fillStyle = '#fed7aa';
      ctx.font = '900 46px Arial, sans-serif';
      ctx.fillText('2ND HALF', width / 2, bannerMidY);
      ctx.restore();
    } else if (frame.clockPhase === 'FULLTIME') {
      const winnerText =
        frame.homeScore > frame.awayScore
          ? `${params.homeTeam.toUpperCase()} WINS!`
          : frame.awayScore > frame.homeScore
            ? `${params.awayTeam.toUpperCase()} WINS!`
            : 'FULL TIME • DRAW!';
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = '#38bdf8';
      ctx.shadowBlur = 20;
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 42px Arial, sans-serif';
      ctx.fillText(winnerText, width / 2, bannerMidY);

      // Prominent centered white card with bold black text in the middle of the screen
      const cardW = 684;
      const cardH = 228;
      const cardX = (width - cardW) / 2;
      const cardY = arenaCenter.y - cardH / 2;

      ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
      ctx.shadowBlur = 24;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.roundRect(cardX, cardY, cardW, cardH, 32);
      ctx.fill();

      ctx.shadowBlur = 0;
      ctx.fillStyle = '#000000';
      ctx.font = '900 44px Arial, sans-serif';
      ctx.fillText('WHICH GAME SHOULD WE', width / 2, arenaCenter.y - 28);
      ctx.fillText('DO NEXT?', width / 2, arenaCenter.y + 30);
      ctx.restore();
    }

    // 9. Bottom Competition Logo (on top), Blue Competition Name, & Game Date (with year)
    ctx.save();
    const compText = (params.competition || 'FOOTBALL').toUpperCase();
    const compFontSize = compText.length > 20 ? 30 : compText.length > 14 ? 36 : 42;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (params.compImg) {
      const logoSize = 76;
      ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
      ctx.shadowBlur = 10;
      ctx.drawImage(params.compImg, width / 2 - logoSize / 2, height - 224, logoSize, logoSize);
    }

    ctx.font = `900 ${compFontSize}px Arial, sans-serif`;
    ctx.fillStyle = '#38bdf8';
    ctx.shadowColor = 'rgba(56, 189, 248, 0.5)';
    ctx.shadowBlur = 12;
    ctx.fillText(compText, width / 2, height - 120);

    if (params.gameDateLabel) {
      ctx.font = '800 28px Arial, sans-serif';
      ctx.fillStyle = '#e2e8f0';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
      ctx.shadowBlur = 10;
      ctx.fillText(params.gameDateLabel, width / 2, height - 68);
    }
    ctx.restore();

    // End camera vibration transform
    ctx.restore();
  }

  public async render(input: SimulationVideoRenderInput): Promise<VideoComposerResult> {
    this.validate(input);

    const notify = (pct: number, msg: string) => {
      console.log(`[SimulationVideoPipeline ${input.jobId}] ${pct}%: ${msg}`);
      input.onProgress?.(pct, msg);
    };

    notify(5, 'Initializing neon match simulation workspace');
    const workDir = path.join(os.tmpdir(), 'goalcast_render', input.jobId);
    if (!fs.existsSync(workDir)) fs.mkdirSync(workDir, { recursive: true });

    const width = 720;
    const height = 1280;
    const fps = 30;
    const durationSeconds = input.durationSeconds ?? 60;

    const homeColor = this.resolveTeamColor(input.homeTeamColor, '#38bdf8');
    const awayColor = this.resolveTeamColor(input.awayTeamColor, '#facc15');

    // 1. Run 2D Physics Simulation
    notify(12, `Simulating ${input.homeTeam} vs ${input.awayTeam}`);
    const sim = runMatchPhysicsSimulation({
      width,
      height,
      fps,
      durationSeconds,
      seed: input.seed,
      homeTeamColor: homeColor,
      awayTeamColor: awayColor
    });

    // 2. Load Team & Competition Crests + Synthesize Audio Track
    notify(20, 'Loading team crests & synthesizing match sound effects');
    const [homeImg, awayImg, compImg] = await Promise.all([
      this.loadTeamCrestImage(input.homeTeam, input.homeTeamLogo),
      this.loadTeamCrestImage(input.awayTeam, input.awayTeamLogo),
      input.competitionLogo
        ? loadImage(input.competitionLogo).catch(() => null)
        : Promise.resolve(null)
    ]);

    const goalRoarAudioPath = this.resolveGoalRoarAudioPath();
    const audioWavPath = path.join(workDir, 'sim_audio.wav');
    synthesizeSimulationAudioWav(
      sim.audioEvents,
      sim.durationSeconds,
      audioWavPath,
      !goalRoarAudioPath
    );

    // 3. Render Canvas Frames & Pipe Raw RGBA Directly into FFmpeg
    notify(28, `Rendering ${sim.frames.length} neon simulation frames`);
    const outputVideoPath = path.join(workDir, `goalcast_sim_${input.jobId}.mp4`);
    const gameDateLabel = this.formatGameDateDisplay(input.targetDate);
    const bgCanvas = await this.createBackgroundCanvas(width, height);
    const crowdAudioPath = this.resolveStadiumCrowdAudioPath();
    const frameCanvas = createCanvas(width, height);
    const ctx = frameCanvas.getContext('2d');

    await new Promise<void>((resolve, reject) => {
      const ffArgs: string[] = [
        '-y',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgba',
        '-s',
        `${width}x${height}`,
        '-r',
        String(fps),
        '-i',
        'pipe:0',
        '-i',
        audioWavPath
      ];

      let nextInputIdx = 2;
      const audioFilterParts: string[] = [
        '[1:a]volume=1.05,aformat=sample_rates=44100:channel_layouts=stereo[sfx]'
      ];
      const mixLabels: string[] = ['[sfx]'];

      if (crowdAudioPath) {
        const crowdIdx = nextInputIdx++;
        ffArgs.push('-stream_loop', '-1', '-i', crowdAudioPath);
        audioFilterParts.push(
          `[${crowdIdx}:a]volume=0.35,aformat=sample_rates=44100:channel_layouts=stereo[crowd]`
        );
        mixLabels.push('[crowd]');
      }

      if (goalRoarAudioPath && sim.goalMinutes.length > 0) {
        for (let gIdx = 0; gIdx < sim.goalMinutes.length; gIdx++) {
          const roarInputIdx = nextInputIdx++;
          const delayMs = Math.max(0, Math.round(sim.goalMinutes[gIdx].timeSec * 1000));
          ffArgs.push('-i', goalRoarAudioPath);
          audioFilterParts.push(
            `[${roarInputIdx}:a]volume=1.35,afade=t=out:st=2.05:d=1.0,aformat=sample_rates=44100:channel_layouts=stereo,adelay=${delayMs}|${delayMs}[goal_roar_${gIdx}]`
          );
          mixLabels.push(`[goal_roar_${gIdx}]`);
        }
      }

      if (mixLabels.length > 1) {
        audioFilterParts.push(
          `${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=first:dropout_transition=0,loudnorm=I=-16:TP=-1.5:LRA=11[aout]`
        );
        ffArgs.push(
          '-filter_complex',
          audioFilterParts.join(';'),
          '-map',
          '0:v:0',
          '-map',
          '[aout]'
        );
      } else {
        ffArgs.push('-map', '0:v:0', '-map', '1:a:0');
      }

      ffArgs.push(
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '21',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-movflags',
        '+faststart',
        '-shortest',
        outputVideoPath
      );

      const ff = spawn(ffmpegBinaryPath, ffArgs);

      let stderrTail = '';
      ff.stderr.on('data', (chunk: Buffer) => {
        stderrTail = (stderrTail + chunk.toString()).slice(-1500);
      });

      ff.on('error', (err) => reject(err));
      ff.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`FFmpeg exited with code ${code}: ${stderrTail}`));
      });

      (async () => {
        try {
          const total = sim.frames.length;
          for (let i = 0; i < total; i++) {
            this.drawFrame(ctx, bgCanvas, sim.frames[i], {
              width,
              height,
              arenaCenter: sim.arenaCenter,
              arenaRadius: sim.arenaRadius,
              goalNetDepth: sim.goalNetDepth,
              homeTeam: input.homeTeam,
              awayTeam: input.awayTeam,
              homeColor,
              awayColor,
              competition: input.competition,
              gameDateLabel,
              homeImg,
              awayImg,
              compImg
            });

            const rawRgba = frameCanvas.data();
            const ok = ff.stdin.write(rawRgba);
            if (!ok) {
              await new Promise<void>((res) => ff.stdin.once('drain', res));
            }

            if (i > 0 && i % 150 === 0) {
              const pct = 28 + Math.round((i / total) * 64);
              notify(pct, `Rendering simulation (${Math.round((i / total) * 100)}%)`);
            }
          }
          ff.stdin.end();
        } catch (writeErr) {
          ff.kill('SIGKILL');
          reject(writeErr);
        }
      })();
    });

    // 4. Extract Thumbnail
    notify(95, 'Extracting thumbnail frame');
    let thumbnailPath: string | undefined;
    const thumbTs = Math.min(
      Math.max(1, input.thumbnailTimestamp ?? Math.round(durationSeconds * 0.5)),
      Math.max(1, durationSeconds - 1)
    );
    try {
      thumbnailPath = path.join(workDir, 'thumbnail.jpg');
      await new Promise<void>((resolve, reject) => {
        ffmpeg(outputVideoPath)
          .screenshots({
            timestamps: [thumbTs],
            filename: path.basename(thumbnailPath!),
            folder: path.dirname(thumbnailPath!),
            size: `${width}x${height}`
          })
          .on('end', () => resolve())
          .on('error', (err) => reject(err));
      });
    } catch (thumbErr) {
      console.warn('[SimulationVideoPipeline] Thumbnail extraction failed:', thumbErr);
      thumbnailPath = undefined;
    }

    notify(100, `Simulation complete (${sim.homeScore} - ${sim.awayScore})!`);
    return {
      videoPath: outputVideoPath,
      thumbnailPath,
      durationSeconds: Math.round(sim.durationSeconds)
    };
  }
}

export const simulationVideoPipeline = new SimulationVideoPipeline();
