import path from 'path';
import fs from 'fs';
import os from 'os';
import ffmpeg from 'fluent-ffmpeg';
import { assetsManager } from '../assetsManager';
import { overlayGenerator } from '../overlayGenerator';
import { videoComposer, VideoComposerResult } from '../videoComposer';
import { getTTSService } from '../../tts/ttsFactory';
import { evaluateGameStatusFromScore } from '../../predictions/scoreEvaluator';
import {
  DEFAULT_BACKGROUND_AUDIO,
  DEFAULT_BACKGROUND_VIDEO,
  DEFAULT_THUMBNAIL_TIMESTAMP,
  DEFAULT_TTS_SPEED,
  DEFAULT_VOICE_ACTOR
} from '../../../constants/videoDefaults';
import {
  IVideoPipeline,
  RecapGameItem,
  RecapVideoRenderInput,
  VideoValidationError
} from './videoTypes';

try {
  const ffmpegInstaller = require('@ffmpeg-installer/ffmpeg');
  const ffprobeInstaller = require('@ffprobe-installer/ffprobe');
  if (ffmpegInstaller?.path) ffmpeg.setFfmpegPath(ffmpegInstaller.path);
  if (ffprobeInstaller?.path) ffmpeg.setFfprobePath(ffprobeInstaller.path);
} catch (e) {
  console.warn('[RecapVideoPipeline] Could not set ffmpeg binary from installer package:', e);
}

interface RecapPreparedGame extends RecapGameItem {
  homeScore: number;
  awayScore: number;
  status: 'HIT' | 'MISS' | 'PENDING';
}

export class RecapVideoPipeline implements IVideoPipeline<RecapVideoRenderInput> {
  public readonly type = 'RECAP' as const;

  /**
   * Strictly enforces that every game in the group has both homeScore and awayScore set.
   */
  public validate(input: RecapVideoRenderInput): void {
    if (!Array.isArray(input.games) || input.games.length === 0) {
      throw new VideoValidationError('Cannot generate a recap video for a group with no games.');
    }

    const missing = input.games.filter(
      (g) =>
        g.homeScore === null ||
        g.homeScore === undefined ||
        g.awayScore === null ||
        g.awayScore === undefined ||
        !Number.isInteger(g.homeScore) ||
        !Number.isInteger(g.awayScore) ||
        g.homeScore < 0 ||
        g.awayScore < 0
    );

    if (missing.length > 0) {
      const names = missing
        .slice(0, 3)
        .map((g) => `${g.homeTeam} vs ${g.awayTeam}`)
        .join(', ');
      throw new VideoValidationError(
        `All game scores must be set before generating a recap video. Missing score for: ${names}${
          missing.length > 3 ? ` (+${missing.length - 3} more)` : ''
        }.`
      );
    }
  }

  /**
   * Orders games for recap presentation: all HIT games first, followed by MISS games.
   */
  public orderRecapGames<T extends { status: 'HIT' | 'MISS' | 'PENDING' }>(games: T[]): T[] {
    const hits = games.filter((g) => g.status === 'HIT');
    const misses = games.filter((g) => g.status !== 'HIT');
    return [...hits, ...misses];
  }

  /**
   * Creative intro script announcing hits vs total, plus either congratulations (clean sweep)
   * or the exact number of misses.
   * Uses lowercase "hit" / "miss" so TTS pronounces them as words instead of spelling letters.
   */
  public buildIntroSpeech(
    hitCount: number,
    totalCount: number,
    missCount: number,
    customIntroSpeech?: string
  ): string {
    const custom = (customIntroSpeech || '').trim();
    const prefix = custom ? `${custom}${/[.!?]$/.test(custom) ? '' : '!'} ` : '';

    if (totalCount > 0 && hitCount === totalCount) {
      return `${prefix}Boom! ${hitCount} out of ${totalCount} predictions hit! That is a 100 percent clean sweep! Huge congratulations to everyone who tailed this slip!`;
    }

    const missWord = missCount === 1 ? 'miss' : 'misses';
    if (hitCount === 0) {
      return `${prefix}Recap time! Zero out of ${totalCount} predictions hit today, with ${missCount} ${missWord}. Full transparency always, let's break down every single match!`;
    }

    return `${prefix}Recap time! ${hitCount} out of ${totalCount} predictions hit, with ${missCount} ${missWord}. Let's start with our winning hits first!`;
  }

  /**
   * Transition speech introducing the misses after all hit games have been presented.
   */
  public buildMissSectionIntroSpeech(missCount: number): string {
    if (missCount === 1) {
      return 'Now for full transparency, let us look at the 1 miss.';
    }
    return `Now for full transparency, let us look at the ${missCount} misses.`;
  }

  /**
   * Beat 1 spoken line for a single game: matchup + final score.
   */
  public buildGameScoreSpeech(index: number, game: RecapPreparedGame): string {
    const num = index + 1;
    if (game.homeScore === game.awayScore) {
      return `Game ${num}: ${game.homeTeam} against ${game.awayTeam} ended in a ${game.homeScore} to ${game.awayScore} draw!`;
    }
    return `Game ${num}: ${game.homeTeam} versus ${game.awayTeam} finished ${game.homeScore} to ${game.awayScore}!`;
  }

  /**
   * Beat 2 spoken line for a single game: prediction + hit/miss verdict (lowercase for natural TTS).
   */
  public buildGameVerdictSpeech(game: RecapPreparedGame): string {
    const selections = game.selections || [];
    const pickText =
      selections.length > 0
        ? selections.map((s) => s.spokenText || s.label || s.code).join(' and ')
        : 'our pick';

    if (game.status === 'HIT') {
      return `Our prediction was ${pickText}, and that is a massive hit!`;
    }
    return `Our prediction was ${pickText}, and unfortunately that one is a miss.`;
  }

  /**
   * Creative outro call-to-action.
   */
  public buildOutroSpeech(hitCount: number, totalCount: number): string {
    if (totalCount > 0 && hitCount === totalCount) {
      return 'What a clean sweep! Smash like, hit follow, and turn on notifications so you catch our next winning slip tomorrow!';
    }
    return 'That wraps up the full matchday recap! Drop your results in the comments, hit follow, and come back stronger with us tomorrow!';
  }

  public async render(input: RecapVideoRenderInput): Promise<VideoComposerResult> {
    this.validate(input);

    const notify = (pct: number, msg: string) => {
      console.log(`[RecapVideoPipeline ${input.jobId}] ${pct}%: ${msg}`);
      input.onProgress?.(pct, msg);
    };

    notify(5, 'Initializing recap video workspace');
    const workDir = path.join(os.tmpdir(), 'goalcast_render', input.jobId);
    if (!fs.existsSync(workDir)) fs.mkdirSync(workDir, { recursive: true });

    // Prepare evaluated games, ordered with all HIT games first, then MISS games
    const evaluatedGames: RecapPreparedGame[] = input.games.map((g) => {
      const homeScore = g.homeScore as number;
      const awayScore = g.awayScore as number;
      const status =
        g.evaluatedStatus && g.evaluatedStatus !== 'PENDING'
          ? g.evaluatedStatus
          : evaluateGameStatusFromScore({
              homeScore,
              awayScore,
              selections: g.selections || []
            });
      return {
        ...g,
        homeScore,
        awayScore,
        status
      };
    });
    const preparedGames = this.orderRecapGames(evaluatedGames);

    const totalCount = preparedGames.length;
    const hitCount = preparedGames.filter((g) => g.status === 'HIT').length;
    const missCount = totalCount - hitCount;
    const isAllHit = totalCount > 0 && hitCount === totalCount;
    const hasMissSectionIntro = hitCount > 0 && missCount > 0;
    const missSectionInsertIndex = hasMissSectionIntro ? hitCount : -1;

    const tts = getTTSService();
    const voice = input.voiceActor || DEFAULT_VOICE_ACTOR;
    const ttsSpeed = DEFAULT_TTS_SPEED;
    const soundEffects = assetsManager.getSoundEffects();

    // 1. Synthesize Voiceover Clips
    notify(15, `Synthesizing recap voiceover (${hitCount}/${totalCount} HIT)`);

    const introText = this.buildIntroSpeech(hitCount, totalCount, missCount, input.customIntroSpeech);
    const introSpeech = await tts.generateSpeech(introText, {
      voice,
      speed: ttsSpeed,
      mood: 'excited',
      outputFilePath: path.join(workDir, 'recap_intro.wav')
    });

    const transText = isAllHit
      ? 'Drop a like for that clean sweep, and let us relive every single match!'
      : 'Drop a like for full transparency, and let us check every single match!';
    const transSpeech = await tts.generateSpeech(transText, {
      voice,
      speed: ttsSpeed,
      outputFilePath: path.join(workDir, 'recap_trans.wav')
    });

    let missIntroText = '';
    let missIntroSpeech: { filePath: string; durationSeconds: number } | null = null;
    if (hasMissSectionIntro) {
      missIntroText = this.buildMissSectionIntroSpeech(missCount);
      missIntroSpeech = await tts.generateSpeech(missIntroText, {
        voice,
        speed: ttsSpeed,
        outputFilePath: path.join(workDir, 'recap_miss_intro.wav')
      });
    }

    const matchScenes: {
      game: RecapPreparedGame;
      scoreText: string;
      scoreAudioPath: string;
      scoreDuration: number;
      verdictText: string;
      verdictAudioPath: string;
      verdictDuration: number;
      verdictRevealOffset: number;
      sceneDuration: number;
      cardPngPath: string;
      verdictPngPath: string;
    }[] = [];

    for (let i = 0; i < preparedGames.length; i++) {
      const game = preparedGames[i];
      notify(
        22 + Math.round((i / preparedGames.length) * 24),
        `Synthesizing game ${i + 1}/${preparedGames.length}: ${game.homeTeam} ${game.homeScore}-${game.awayScore} ${game.awayTeam}`
      );

      const scoreText = this.buildGameScoreSpeech(i, game);
      const verdictText = this.buildGameVerdictSpeech(game);

      const scoreSpeech = await tts.generateSpeech(scoreText, {
        voice,
        speed: ttsSpeed,
        outputFilePath: path.join(workDir, `recap_game_${i}_score.wav`)
      });

      const verdictSpeech = await tts.generateSpeech(verdictText, {
        voice,
        speed: ttsSpeed,
        mood: game.status === 'HIT' ? 'excited' : 'normal',
        outputFilePath: path.join(workDir, `recap_game_${i}_verdict.wav`)
      });

      const verdictRevealOffset = 0.35 + scoreSpeech.durationSeconds + 0.18;
      const sceneDuration = verdictRevealOffset + 0.1 + verdictSpeech.durationSeconds + 0.55;

      matchScenes.push({
        game,
        scoreText,
        scoreAudioPath: scoreSpeech.filePath,
        scoreDuration: scoreSpeech.durationSeconds,
        verdictText,
        verdictAudioPath: verdictSpeech.filePath,
        verdictDuration: verdictSpeech.durationSeconds,
        verdictRevealOffset,
        sceneDuration,
        cardPngPath: path.join(workDir, `recap_card_${i}.png`),
        verdictPngPath: path.join(workDir, `recap_verdict_${i}.png`)
      });
    }

    const outroText = this.buildOutroSpeech(hitCount, totalCount);
    const outroSpeech = await tts.generateSpeech(outroText, {
      voice,
      speed: ttsSpeed,
      mood: isAllHit ? 'excited' : 'normal',
      outputFilePath: path.join(workDir, 'recap_outro.wav')
    });

    // 2. Generate Visual Overlays
    notify(50, 'Generating recap summary hero card & per-game overlays');

    const summaryHeroPng = path.join(workDir, 'recap_summary_hero.png');
    await overlayGenerator.generateRecapSummaryHeroOverlay(
      preparedGames.map((g) => ({
        homeTeam: g.homeTeam,
        awayTeam: g.awayTeam,
        homeScore: g.homeScore,
        awayScore: g.awayScore,
        status: g.status,
        selections: g.selections
      })),
      hitCount,
      missCount,
      input.targetDate,
      summaryHeroPng
    );

    const likeCalloutPng = path.join(workDir, 'recap_like_callout.png');
    await overlayGenerator.generateLikeCalloutOverlay(likeCalloutPng);

    const subscribeCalloutPng = path.join(workDir, 'recap_subscribe_callout.png');
    await overlayGenerator.generateSubscribeCalloutOverlay(subscribeCalloutPng);

    let missSectionIntroPng: string | undefined;
    if (hasMissSectionIntro) {
      missSectionIntroPng = path.join(workDir, 'recap_miss_section_intro.png');
      await overlayGenerator.generateMissSectionIntroOverlay(missCount, missSectionIntroPng);
    }

    for (let i = 0; i < matchScenes.length; i++) {
      const m = matchScenes[i];
      await overlayGenerator.generateRecapMatchCardOverlay(
        m.game,
        i + 1,
        matchScenes.length,
        m.cardPngPath
      );
      const predLabel =
        (m.game.selections || [])
          .map((s) => overlayGenerator.formatShortPrediction(s.code, s.label))
          .join(' + ') || 'Pick';
      await overlayGenerator.generateRecapVerdictStampOverlay(
        m.game.status,
        predLabel,
        m.verdictPngPath
      );
    }

    // 3. Timeline & Karaoke Subtitles
    const introDuration = Math.max(introSpeech.durationSeconds + 0.9, 3.6);
    const transDuration = Math.max(transSpeech.durationSeconds + 0.4, 2.0);
    const missIntroDuration = missIntroSpeech
      ? Math.max(missIntroSpeech.durationSeconds + 0.6, 2.0)
      : 0;
    const outroDuration = Math.max(outroSpeech.durationSeconds + 1.0, 2.8);
    const matchesTotalDuration = matchScenes.reduce((acc, s) => acc + s.sceneDuration, 0);
    const totalDuration =
      introDuration + transDuration + matchesTotalDuration + missIntroDuration + outroDuration;

    const subtitleSegments: { text: string; start: number; end: number }[] = [];
    let subOffset = 0.3;
    subtitleSegments.push({
      text: introText,
      start: subOffset,
      end: subOffset + introSpeech.durationSeconds
    });
    subOffset += introDuration;

    subtitleSegments.push({
      text: transText,
      start: subOffset,
      end: subOffset + transSpeech.durationSeconds
    });
    subOffset += transDuration;

    for (let i = 0; i < matchScenes.length; i++) {
      if (i === missSectionInsertIndex && missIntroSpeech) {
        subtitleSegments.push({
          text: missIntroText,
          start: subOffset + 0.2,
          end: subOffset + 0.2 + missIntroSpeech.durationSeconds
        });
        subOffset += missIntroDuration;
      }

      const m = matchScenes[i];
      subtitleSegments.push({
        text: m.scoreText,
        start: subOffset + 0.35,
        end: subOffset + 0.35 + m.scoreDuration
      });
      subtitleSegments.push({
        text: m.verdictText,
        start: subOffset + m.verdictRevealOffset + 0.1,
        end: subOffset + m.verdictRevealOffset + 0.1 + m.verdictDuration
      });
      subOffset += m.sceneDuration;
    }

    subtitleSegments.push({
      text: outroText,
      start: subOffset,
      end: subOffset + outroSpeech.durationSeconds
    });

    const assSubtitlesPath = path.join(workDir, 'recap_subtitles.ass');
    this.generateAssSubtitles(subtitleSegments, assSubtitlesPath);

    // 4. Resolve Media Assets & Mix Master Audio
    notify(65, 'Mixing recap master audio track with SFX');
    const bgVideoPath = assetsManager.getAssetPath(input.backgroundVideo || DEFAULT_BACKGROUND_VIDEO);
    const bgAudioPath = assetsManager.getAssetPath(input.backgroundAudio || DEFAULT_BACKGROUND_AUDIO);
    const masterAudioPath = path.join(workDir, 'recap_master_audio.wav');

    await this.mixRecapAudio({
      bgAudioPath,
      totalDuration,
      introAudioPath: introSpeech.filePath,
      introDuration,
      isAllHit,
      celebrationSfxPath: soundEffects.celebration,
      transAudioPath: transSpeech.filePath,
      transDuration,
      missIntroAudioPath: missIntroSpeech?.filePath,
      missIntroDuration,
      missSectionInsertIndex,
      dingPath: soundEffects.ding,
      swooshPath: soundEffects.swoosh,
      matchScenes: matchScenes.map((m) => ({
        scoreAudioPath: m.scoreAudioPath,
        verdictAudioPath: m.verdictAudioPath,
        verdictRevealOffset: m.verdictRevealOffset,
        sceneDuration: m.sceneDuration,
        isHit: m.game.status === 'HIT'
      })),
      outroAudioPath: outroSpeech.filePath,
      masterAudioPath
    });

    // 5. Render Final Recap MP4
    notify(78, 'Rendering final recap MP4 video with animations');
    const outputVideoPath = path.join(workDir, `goalcast_recap_${input.jobId}.mp4`);

    await this.composeRecapVideo({
      totalDuration,
      bgVideoPath,
      masterAudioPath,
      summaryHeroPng,
      introDuration,
      isAllHit,
      likeCalloutPng,
      subscribeCalloutPng,
      transDuration,
      missSectionIntroPng,
      missIntroDuration,
      missSectionInsertIndex,
      matchScenes: matchScenes.map((m) => ({
        cardPngPath: m.cardPngPath,
        verdictPngPath: m.verdictPngPath,
        verdictRevealOffset: m.verdictRevealOffset,
        sceneDuration: m.sceneDuration
      })),
      outroDuration,
      assSubtitlesPath,
      outputVideoPath
    });

    // 6. Extract Thumbnail
    notify(95, 'Extracting thumbnail frame');
    let thumbnailPath: string | undefined;
    const thumbTimestamp = Math.min(
      Math.max(0.5, input.thumbnailTimestamp ?? DEFAULT_THUMBNAIL_TIMESTAMP),
      Math.max(0.5, totalDuration - 0.5)
    );
    try {
      thumbnailPath = path.join(workDir, 'thumbnail.jpg');
      await this.extractThumbnail(outputVideoPath, thumbnailPath, thumbTimestamp);
    } catch (thumbErr) {
      console.warn('[RecapVideoPipeline] Thumbnail extraction failed:', thumbErr);
      thumbnailPath = undefined;
    }

    notify(100, 'Recap video generation complete!');
    return {
      videoPath: outputVideoPath,
      thumbnailPath,
      durationSeconds: Math.round(totalDuration)
    };
  }

  private mixRecapAudio(params: {
    bgAudioPath: string;
    totalDuration: number;
    introAudioPath: string;
    introDuration: number;
    isAllHit: boolean;
    celebrationSfxPath?: string;
    transAudioPath: string;
    transDuration: number;
    missIntroAudioPath?: string;
    missIntroDuration: number;
    missSectionInsertIndex: number;
    dingPath?: string;
    swooshPath: string;
    matchScenes: {
      scoreAudioPath: string;
      verdictAudioPath: string;
      verdictRevealOffset: number;
      sceneDuration: number;
      isHit: boolean;
    }[];
    outroAudioPath: string;
    masterAudioPath: string;
  }): Promise<void> {
    return new Promise((resolve, reject) => {
      const command = ffmpeg();

      // 0: Background music
      command.input(params.bgAudioPath).inputOptions(['-stream_loop -1']);
      // 1: Intro voice
      command.input(params.introAudioPath);
      // 2: Intro swoosh
      command.input(params.swooshPath);

      let inputCount = 3;
      let celebSfxIdx = -1;
      if (params.isAllHit && params.celebrationSfxPath && fs.existsSync(params.celebrationSfxPath)) {
        celebSfxIdx = inputCount++;
        command.input(params.celebrationSfxPath);
      }

      const transVoiceIdx = inputCount++;
      command.input(params.transAudioPath);

      const hasDing = Boolean(params.dingPath && fs.existsSync(params.dingPath));
      let transDingIdx = -1;
      if (hasDing) {
        transDingIdx = inputCount++;
        command.input(params.dingPath!);
      }

      let missIntroVoiceIdx = -1;
      let missIntroSwooshIdx = -1;
      if (
        params.missSectionInsertIndex >= 0 &&
        params.missIntroDuration > 0 &&
        params.missIntroAudioPath &&
        fs.existsSync(params.missIntroAudioPath)
      ) {
        missIntroVoiceIdx = inputCount++;
        command.input(params.missIntroAudioPath);
        missIntroSwooshIdx = inputCount++;
        command.input(params.swooshPath);
      }

      const matchInputs: {
        cardSwooshIdx: number;
        verdictSfxIdx: number;
        scoreVoiceIdx: number;
        verdictVoiceIdx: number;
        isHit: boolean;
      }[] = [];

      for (const m of params.matchScenes) {
        const cardSwooshIdx = inputCount++;
        command.input(params.swooshPath);

        const verdictSfxIdx = inputCount++;
        // Use ding SFX for HIT stamps and swoosh pop for MISS stamps
        command.input(m.isHit && hasDing ? params.dingPath! : params.swooshPath);

        const scoreVoiceIdx = inputCount++;
        command.input(m.scoreAudioPath);

        const verdictVoiceIdx = inputCount++;
        command.input(m.verdictAudioPath);

        matchInputs.push({
          cardSwooshIdx,
          verdictSfxIdx,
          scoreVoiceIdx,
          verdictVoiceIdx,
          isHit: m.isHit
        });
      }

      const outroVoiceIdx = inputCount++;
      command.input(params.outroAudioPath);

      const filterSteps: string[] = [];
      const wholeSamples = Math.ceil(params.totalDuration * 44100);
      let currentOffset = 0.3;

      filterSteps.push(
        `[0:a]volume=0.20,atrim=0:${params.totalDuration},aformat=sample_rates=44100:channel_layouts=stereo[bgm]`
      );

      // Intro voice & swoosh (+ celebration SFX when all hit)
      const introMs = Math.round(currentOffset * 1000);
      filterSteps.push(
        `[1:a]volume=1.5,aformat=sample_rates=44100:channel_layouts=stereo,adelay=${introMs}|${introMs},apad=whole_len=${wholeSamples}[intro_v]`
      );
      filterSteps.push(
        `[2:a]volume=1.0,aformat=sample_rates=44100:channel_layouts=stereo,adelay=0|0,apad=whole_len=${wholeSamples}[swoosh_0]`
      );
      if (celebSfxIdx >= 0) {
        filterSteps.push(
          `[${celebSfxIdx}:a]volume=1.05,aformat=sample_rates=44100:channel_layouts=stereo,adelay=${introMs}|${introMs},apad=whole_len=${wholeSamples}[celeb_sfx]`
        );
      }
      currentOffset += params.introDuration;

      // Transition voice + ding
      const transMs = Math.round(currentOffset * 1000);
      filterSteps.push(
        `[${transVoiceIdx}:a]volume=1.5,aformat=sample_rates=44100:channel_layouts=stereo,adelay=${transMs}|${transMs},apad=whole_len=${wholeSamples}[trans_v]`
      );
      if (transDingIdx >= 0) {
        filterSteps.push(
          `[${transDingIdx}:a]volume=0.95,aformat=sample_rates=44100:channel_layouts=stereo,adelay=${transMs}|${transMs},apad=whole_len=${wholeSamples}[trans_ding]`
        );
      }
      currentOffset += params.transDuration;

      // Per-game scenes (with optional Miss Section Intro right before the first miss)
      for (let i = 0; i < params.matchScenes.length; i++) {
        if (i === params.missSectionInsertIndex && missIntroVoiceIdx >= 0) {
          const missSwooshMs = Math.round(currentOffset * 1000);
          const missVoiceMs = Math.round((currentOffset + 0.2) * 1000);
          filterSteps.push(
            `[${missIntroSwooshIdx}:a]volume=0.95,aformat=sample_rates=44100:channel_layouts=stereo,adelay=${missSwooshMs}|${missSwooshMs},apad=whole_len=${wholeSamples}[miss_intro_swoosh]`
          );
          filterSteps.push(
            `[${missIntroVoiceIdx}:a]volume=1.5,aformat=sample_rates=44100:channel_layouts=stereo,adelay=${missVoiceMs}|${missVoiceMs},apad=whole_len=${wholeSamples}[miss_intro_v]`
          );
          currentOffset += params.missIntroDuration;
        }

        const m = params.matchScenes[i];
        const mi = matchInputs[i];

        const cardSwooshMs = Math.round(currentOffset * 1000);
        const scoreVoiceMs = Math.round((currentOffset + 0.35) * 1000);
        const verdictTime = currentOffset + m.verdictRevealOffset;
        const verdictSfxMs = Math.round(verdictTime * 1000);
        const verdictVoiceMs = Math.round((verdictTime + 0.1) * 1000);

        filterSteps.push(
          `[${mi.cardSwooshIdx}:a]volume=0.95,aformat=sample_rates=44100:channel_layouts=stereo,adelay=${cardSwooshMs}|${cardSwooshMs},apad=whole_len=${wholeSamples}[card_swoosh_${i}]`
        );
        if (mi.isHit && hasDing) {
          filterSteps.push(
            `[${mi.verdictSfxIdx}:a]volume=0.95,aformat=sample_rates=44100:channel_layouts=stereo,adelay=${verdictSfxMs}|${verdictSfxMs},apad=whole_len=${wholeSamples}[verdict_sfx_${i}]`
          );
        } else {
          filterSteps.push(
            `[${mi.verdictSfxIdx}:a]asetrate=44100*0.85,aresample=44100,volume=0.6,aformat=sample_rates=44100:channel_layouts=stereo,adelay=${verdictSfxMs}|${verdictSfxMs},apad=whole_len=${wholeSamples}[verdict_sfx_${i}]`
          );
        }
        filterSteps.push(
          `[${mi.scoreVoiceIdx}:a]volume=1.5,aformat=sample_rates=44100:channel_layouts=stereo,adelay=${scoreVoiceMs}|${scoreVoiceMs},apad=whole_len=${wholeSamples}[score_v_${i}]`
        );
        filterSteps.push(
          `[${mi.verdictVoiceIdx}:a]volume=1.5,aformat=sample_rates=44100:channel_layouts=stereo,adelay=${verdictVoiceMs}|${verdictVoiceMs},apad=whole_len=${wholeSamples}[verdict_v_${i}]`
        );

        currentOffset += m.sceneDuration;
      }

      // Outro voice
      const outroMs = Math.round(currentOffset * 1000);
      filterSteps.push(
        `[${outroVoiceIdx}:a]volume=1.5,aformat=sample_rates=44100:channel_layouts=stereo,adelay=${outroMs}|${outroMs},apad=whole_len=${wholeSamples}[outro_v]`
      );

      const mixInputs = ['[bgm]', '[intro_v]', '[swoosh_0]'];
      if (celebSfxIdx >= 0) mixInputs.push('[celeb_sfx]');
      mixInputs.push('[trans_v]');
      if (transDingIdx >= 0) mixInputs.push('[trans_ding]');
      if (missIntroVoiceIdx >= 0) mixInputs.push('[miss_intro_swoosh]', '[miss_intro_v]');
      for (let i = 0; i < params.matchScenes.length; i++) {
        mixInputs.push(
          `[card_swoosh_${i}]`,
          `[verdict_sfx_${i}]`,
          `[score_v_${i}]`,
          `[verdict_v_${i}]`
        );
      }
      mixInputs.push('[outro_v]');

      filterSteps.push(
        `${mixInputs.join('')}amix=inputs=${mixInputs.length}:duration=first:dropout_transition=999999,loudnorm=I=-16:TP=-1.5:LRA=11,aformat=sample_rates=44100:channel_layouts=stereo[aout]`
      );

      command
        .complexFilter(filterSteps.join(';'), ['aout'])
        .duration(params.totalDuration)
        .audioCodec('pcm_s16le')
        .output(params.masterAudioPath)
        .on('end', () => resolve())
        .on('error', (err) => reject(err))
        .run();
    });
  }

  private composeRecapVideo(params: {
    totalDuration: number;
    bgVideoPath: string;
    masterAudioPath: string;
    summaryHeroPng: string;
    introDuration: number;
    isAllHit: boolean;
    likeCalloutPng: string;
    subscribeCalloutPng: string;
    transDuration: number;
    missSectionIntroPng?: string;
    missIntroDuration: number;
    missSectionInsertIndex: number;
    matchScenes: {
      cardPngPath: string;
      verdictPngPath: string;
      verdictRevealOffset: number;
      sceneDuration: number;
    }[];
    outroDuration: number;
    assSubtitlesPath: string;
    outputVideoPath: string;
  }): Promise<void> {
    return new Promise((resolve, reject) => {
      const command = ffmpeg();

      // 0: Background video loop
      command.input(params.bgVideoPath).inputOptions(['-stream_loop -1']);
      // 1: Master audio
      command.input(params.masterAudioPath);
      // 2: Summary Hero PNG
      command.input(params.summaryHeroPng);

      let overlayInputIdx = 3;
      let confettiInputIdx = -1;
      if (params.isAllHit) {
        const confettiVideoPath = assetsManager.getAssetPath('confetti_splash.mp4');
        if (fs.existsSync(confettiVideoPath)) {
          confettiInputIdx = overlayInputIdx++;
          command.input(confettiVideoPath);
        }
      }

      let likeCalloutInputIdx = -1;
      if (fs.existsSync(params.likeCalloutPng)) {
        likeCalloutInputIdx = overlayInputIdx++;
        command.input(params.likeCalloutPng);
      }

      let subscribeCalloutInputIdx = -1;
      if (fs.existsSync(params.subscribeCalloutPng)) {
        subscribeCalloutInputIdx = overlayInputIdx++;
        command.input(params.subscribeCalloutPng);
      }

      let missIntroInputIdx = -1;
      if (
        params.missSectionInsertIndex >= 0 &&
        params.missIntroDuration > 0 &&
        params.missSectionIntroPng &&
        fs.existsSync(params.missSectionIntroPng)
      ) {
        missIntroInputIdx = overlayInputIdx++;
        command.input(params.missSectionIntroPng);
      }

      const matchCardIndices: number[] = [];
      const matchVerdictIndices: number[] = [];
      for (const m of params.matchScenes) {
        matchCardIndices.push(overlayInputIdx++);
        command.input(m.cardPngPath);

        matchVerdictIndices.push(overlayInputIdx++);
        command.input(m.verdictPngPath);
      }

      const filters: string[] = [
        `[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1[bg]`
      ];

      let lastVideoStage = '[bg]';
      let currentTime = 0;

      // 1. Intro Recap Summary Hero Card (+ Confetti Burst when ALL games are HIT!)
      const introStart = currentTime;
      const introEnd = introStart + params.introDuration;
      filters.push(
        `${lastVideoStage}[2:v]overlay=x='if(lt(t,${introStart + 0.4}), -w + w*(t-${introStart})/0.4, if(gt(t,${introEnd - 0.4}), (w*(t-(${introEnd - 0.4}))/0.4)*-1, (W-w)/2))':y='(H-h)/2':enable='between(t,${introStart},${introEnd})'[v_recap_intro]`
      );
      lastVideoStage = '[v_recap_intro]';

      if (confettiInputIdx >= 0) {
        filters.push(
          `[${confettiInputIdx}:v]colorkey=0x000000:0.1:0.1,setpts=PTS-STARTPTS+${introStart}/TB[recap_confetti_keyed]`,
          `${lastVideoStage}[recap_confetti_keyed]overlay=x=0:y=0:eof_action=pass:enable='between(t,${introStart},${introEnd})'[v_recap_confetti]`
        );
        lastVideoStage = '[v_recap_confetti]';
      }
      currentTime = introEnd;

      // 2. Like Callout Transition Beat
      const transStart = currentTime;
      const transEnd = transStart + params.transDuration;
      if (likeCalloutInputIdx >= 0) {
        const pop1End = Number((transStart + 0.22).toFixed(3));
        const pop2End = Number((transStart + 0.36).toFixed(3));
        const exitStart = Number((transEnd - 0.28).toFixed(3));
        const likeX = `if(gt(t,${exitStart}), (W-w)/2 + (W/2 + w/2)*pow((t-${exitStart})/0.28, 3), (W-w)/2)`;
        const likeY = `if(lt(t,${pop1End}), (H-h)/2 + 120 - 150*(1 - pow(1 - (t-${transStart})/0.22, 3)), if(lt(t,${pop2End}), (H-h)/2 - 30*(1 - (t-${pop1End})/0.14), (H-h)/2 - abs(sin((t-${pop2End})*6.0))*28))`;
        filters.push(
          `${lastVideoStage}[${likeCalloutInputIdx}:v]overlay=x='${likeX}':y='${likeY}':enable='between(t,${transStart},${transEnd})'[v_like_callout]`
        );
        lastVideoStage = '[v_like_callout]';
      }
      currentTime = transEnd;

      // 3. Per-Game Recap Cards + Beat-2 HIT/MISS Verdict Stamp
      const midwayMatchIndex = videoComposer.getMidwayMatchIndex(params.matchScenes.length);
      let midwaySubscribeStart = -1;

      for (let i = 0; i < params.matchScenes.length; i++) {
        if (i === params.missSectionInsertIndex && missIntroInputIdx >= 0) {
          const missStart = currentTime;
          const missEnd = missStart + params.missIntroDuration;
          filters.push(
            `${lastVideoStage}[${missIntroInputIdx}:v]overlay=x='if(lt(t,${missStart + 0.35}), -w + w*(t-${missStart})/0.35, if(gt(t,${missEnd - 0.3}), (w*(t-(${missEnd - 0.3}))/0.3)*-1, (W-w)/2))':y='(H-h)/2':enable='between(t,${missStart},${missEnd})'[v_miss_intro]`
          );
          lastVideoStage = '[v_miss_intro]';
          currentTime = missEnd;
        }

        const m = params.matchScenes[i];
        const cardIdx = matchCardIndices[i];
        const verdictIdx = matchVerdictIndices[i];
        const matchStart = currentTime;
        const matchEnd = matchStart + m.sceneDuration;
        const verdictRevealTime = matchStart + m.verdictRevealOffset;

        if (i === midwayMatchIndex) {
          midwaySubscribeStart = matchStart + 0.35;
        }

        const anim = videoComposer.buildMatchOverlayExpressions(
          matchStart,
          matchEnd,
          verdictRevealTime
        );

        filters.push(
          `${lastVideoStage}[${cardIdx}:v]overlay=x='${anim.cardX}':y='${anim.cardY}':enable='between(t,${matchStart},${matchEnd})'[v_rcard_${i}]`,
          `[v_rcard_${i}][${verdictIdx}:v]overlay=x='${anim.predX}':y='${anim.predY}':enable='between(t,${verdictRevealTime},${matchEnd})'[v_rmatch_${i}]`
        );
        lastVideoStage = `[v_rmatch_${i}]`;
        currentTime = matchEnd;
      }

      // 4. Midway Dangling Follow Callout
      if (subscribeCalloutInputIdx >= 0 && midwaySubscribeStart >= 0) {
        const subStart = Number(midwaySubscribeStart.toFixed(3));
        const maxSubEnd = Math.max(subStart + 1.0, params.totalDuration - params.outroDuration);
        const subEnd = Number(Math.min(subStart + 5.0, maxSubEnd).toFixed(3));
        const dropEnd = Number((subStart + 0.35).toFixed(3));
        const liftStart = Number((subEnd - 0.3).toFixed(3));
        const subX = `(W-w)/2 + sin((t-${subStart})*4.4)*14`;
        const subY = `if(lt(t,${dropEnd}), (H-h)/2 - 140*(1 - pow(1 - (t-${subStart})/0.35, 3)), if(gt(t,${liftStart}), (H-h)/2 - 140*pow((t-${liftStart})/0.30, 3), (H-h)/2 + cos((t-${subStart})*8.8)*4))`;

        filters.push(
          `${lastVideoStage}[${subscribeCalloutInputIdx}:v]overlay=x='${subX}':y='${subY}':enable='between(t,${subStart},${subEnd})'[v_sub]`
        );
        lastVideoStage = '[v_sub]';
      }

      // 5. Karaoke Subtitles
      if (params.assSubtitlesPath && fs.existsSync(params.assSubtitlesPath)) {
        const escapedAss = params.assSubtitlesPath.replace(/\\/g, '/').replace(/:/g, '\\:');
        filters.push(`${lastVideoStage}subtitles='${escapedAss}'[v_subbed]`);
        lastVideoStage = '[v_subbed]';
      }

      command
        .complexFilter(filters.join(';'))
        .outputOptions([
          `-map ${lastVideoStage}`,
          '-map 1:a',
          '-c:v libx264',
          '-preset veryfast',
          '-pix_fmt yuv420p',
          '-c:a aac',
          '-b:a 192k',
          '-shortest',
          '-movflags +faststart'
        ])
        .duration(params.totalDuration)
        .output(params.outputVideoPath)
        .on('end', () => resolve())
        .on('error', (err) => reject(err))
        .run();
    });
  }

  private formatAssTime(seconds: number): string {
    const safeSec = Math.max(0, seconds);
    const h = Math.floor(safeSec / 3600);
    const m = Math.floor((safeSec % 3600) / 60);
    const s = Math.floor(safeSec % 60);
    const cs = Math.floor((safeSec % 1) * 100);
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
  }

  private generateAssSubtitles(
    segments: { text: string; start: number; end: number }[],
    outputPath: string
  ): void {
    const header = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 2

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,62,&H00F8FAFC,&H0000D4FF,&H000F172A,&H80000000,-1,0,0,0,100,100,1,0,1,6,2,8,60,60,165,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

    const events: string[] = [];
    for (const seg of segments) {
      const words = seg.text.trim().split(/\s+/).filter(Boolean);
      if (words.length === 0) continue;

      // Chunk into single-line phrases (max 4 words / 28 chars)
      const chunks: string[][] = [];
      let cur: string[] = [];
      for (const w of words) {
        const candidate = [...cur, w].join(' ');
        if (cur.length >= 4 || (cur.length > 0 && candidate.length > 28)) {
          chunks.push(cur);
          cur = [w];
        } else {
          cur.push(w);
        }
      }
      if (cur.length > 0) chunks.push(cur);

      const totalChars = Math.max(1, words.join('').length);
      const totalDur = Math.max(0.2, seg.end - seg.start);
      let cursor = seg.start;

      for (const chunk of chunks) {
        const chunkChars = Math.max(1, chunk.join('').length);
        const chunkDur = (chunkChars / totalChars) * totalDur;
        const startTs = this.formatAssTime(cursor);
        const endTs = this.formatAssTime(cursor + chunkDur);

        const karaokeWords = chunk
          .map((w) => {
            const wDurCs = Math.max(
              5,
              Math.round(((w.length / chunkChars) * chunkDur) * 100)
            );
            const clean = w.replace(/[{}]/g, '');
            return `{\\kf${wDurCs}}${clean}`;
          })
          .join(' ');

        events.push(`Dialogue: 0,${startTs},${endTs},Default,,0,0,0,,${karaokeWords}`);
        cursor += chunkDur;
      }
    }

    fs.writeFileSync(outputPath, header + events.join('\n') + '\n', 'utf8');
  }

  private extractThumbnail(
    videoPath: string,
    thumbnailPath: string,
    timestampSec: number
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      ffmpeg(videoPath)
        .screenshots({
          timestamps: [timestampSec],
          filename: path.basename(thumbnailPath),
          folder: path.dirname(thumbnailPath),
          size: '1080x1920'
        })
        .on('end', () => resolve())
        .on('error', (err) => reject(err));
    });
  }
}

export const recapVideoPipeline = new RecapVideoPipeline();
