import path from 'path';
import fs from 'fs';
import os from 'os';
import ffmpeg from 'fluent-ffmpeg';
import { assetsManager } from '../assetsManager';
import { overlayGenerator } from '../overlayGenerator';
import { videoComposer, VideoComposerResult } from '../videoComposer';
import { getTTSService } from '../../tts/ttsFactory';
import {
  DEFAULT_BACKGROUND_AUDIO,
  DEFAULT_BACKGROUND_VIDEO,
  DEFAULT_THUMBNAIL_TIMESTAMP,
  DEFAULT_TTS_SPEED,
  DEFAULT_VOICE_ACTOR
} from '../../../constants/videoDefaults';
import {
  CorrectScoreGameItem,
  CorrectScoreVideoRenderInput,
  IVideoPipeline,
  VideoValidationError
} from './videoTypes';

try {
  const ffmpegInstaller = require('@ffmpeg-installer/ffmpeg');
  const ffprobeInstaller = require('@ffprobe-installer/ffprobe');
  if (ffmpegInstaller?.path) ffmpeg.setFfmpegPath(ffmpegInstaller.path);
  if (ffprobeInstaller?.path) ffmpeg.setFfprobePath(ffprobeInstaller.path);
} catch (e) {
  console.warn('[CorrectScoreVideoPipeline] Could not set ffmpeg binary from installer package:', e);
}

export class CorrectScoreVideoPipeline implements IVideoPipeline<CorrectScoreVideoRenderInput> {
  public readonly type = 'CORRECT_SCORE' as const;

  public validate(input: CorrectScoreVideoRenderInput): void {
    if (!Array.isArray(input.games) || input.games.length === 0) {
      throw new VideoValidationError(
        'At least one game with a predicted exact score is required.'
      );
    }

    const invalid = input.games.filter(
      (g) =>
        !Number.isInteger(g.predictedHomeScore) ||
        !Number.isInteger(g.predictedAwayScore) ||
        g.predictedHomeScore < 0 ||
        g.predictedAwayScore < 0
    );

    if (invalid.length > 0) {
      const names = invalid
        .slice(0, 3)
        .map((g) => `${g.homeTeam} vs ${g.awayTeam}`)
        .join(', ');
      throw new VideoValidationError(
        `Every selected game must have a valid predicted score. Missing/invalid score for: ${names}.`
      );
    }
  }

  private formatDisplayDate(dateStr: string): string {
    try {
      const d = new Date(dateStr.includes('T') ? dateStr : `${dateStr}T00:00:00`);
      if (isNaN(d.getTime())) return dateStr.replace(/,/g, '');
      return d
        .toLocaleDateString('en-US', {
          weekday: 'long',
          day: 'numeric',
          month: 'long'
        })
        .replace(/,/g, '');
    } catch {
      return dateStr.replace(/,/g, '');
    }
  }

  public buildIntroSpeech(
    gameCount: number,
    targetDate: string,
    customIntroSpeech?: string
  ): string {
    const formattedDate = this.formatDisplayDate(targetDate);
    const custom = (customIntroSpeech || '').trim();
    const prefix = custom ? `${custom}${/[.!?]$/.test(custom) ? '' : '!'} ` : '';
    return `${prefix}These are our best picks for ${gameCount} exact scores for ${formattedDate}! Can we call every single scoreline?`;
  }

  public buildMatchIntroSpeech(index: number, game: CorrectScoreGameItem): string {
    const num = index + 1;
    return `Match ${num}: ${game.homeTeam} versus ${game.awayTeam}.`;
  }

  public buildScoreRevealSpeech(game: CorrectScoreGameItem): string {
    const h = game.predictedHomeScore;
    const a = game.predictedAwayScore;
    const scorePhrase =
      h === a
        ? `a ${h} to ${a} draw`
        : h > a
          ? `a ${h} to ${a} win for ${game.homeTeam}`
          : `a ${h} to ${a} win for ${game.awayTeam}`;

    const trimmedReason = (game.reason || '').trim().replace(/^because\s+/i, '').trim();
    if (trimmedReason.length > 0) {
      const punctuated = /[.!?]$/.test(trimmedReason) ? trimmedReason : `${trimmedReason}.`;
      return `We predict ${scorePhrase} because ${punctuated}`;
    }

    return `We predict ${scorePhrase}!`;
  }

  public buildOutroSpeech(): string {
    return 'Those are our bold exact score predictions! Drop your own scorelines in the comments, hit follow, and let us see how many we get right!';
  }

  public async render(input: CorrectScoreVideoRenderInput): Promise<VideoComposerResult> {
    this.validate(input);

    const notify = (pct: number, msg: string) => {
      console.log(`[CorrectScoreVideoPipeline ${input.jobId}] ${pct}%: ${msg}`);
      input.onProgress?.(pct, msg);
    };

    notify(5, 'Initializing correct score video workspace');
    const workDir = path.join(os.tmpdir(), 'goalcast_render', input.jobId);
    if (!fs.existsSync(workDir)) fs.mkdirSync(workDir, { recursive: true });

    const tts = getTTSService();
    const voice = input.voiceActor || DEFAULT_VOICE_ACTOR;
    const ttsSpeed = DEFAULT_TTS_SPEED;
    const soundEffects = assetsManager.getSoundEffects();

    // 1. Synthesize Voiceover Clips
    notify(15, `Synthesizing exact score voiceover (${input.games.length} matches)`);

    const introText = this.buildIntroSpeech(
      input.games.length,
      input.targetDate,
      input.customIntroSpeech
    );
    const introSpeech = await tts.generateSpeech(introText, {
      voice,
      speed: ttsSpeed,
      mood: 'excited',
      outputFilePath: path.join(workDir, 'cs_intro.wav')
    });

    const transText = 'Smash like and comment your exact score predictions below before we lock these in!';
    const transSpeech = await tts.generateSpeech(transText, {
      voice,
      speed: ttsSpeed,
      outputFilePath: path.join(workDir, 'cs_trans.wav')
    });

    const matchScenes: {
      game: CorrectScoreGameItem;
      introText: string;
      introAudioPath: string;
      introDuration: number;
      revealText: string;
      revealAudioPath: string;
      revealDuration: number;
      revealOffset: number;
      sceneDuration: number;
      cardPngPath: string;
      centerInfoPngPath: string;
      stampPngPath: string;
    }[] = [];

    for (let i = 0; i < input.games.length; i++) {
      const game = input.games[i];
      notify(
        22 + Math.round((i / input.games.length) * 26),
        `Synthesizing match ${i + 1}/${input.games.length}: ${game.homeTeam} vs ${game.awayTeam}`
      );

      const mIntroText = this.buildMatchIntroSpeech(i, game);
      const mRevealText = this.buildScoreRevealSpeech(game);

      const mIntroSpeech = await tts.generateSpeech(mIntroText, {
        voice,
        speed: ttsSpeed,
        outputFilePath: path.join(workDir, `cs_match_${i}_intro.wav`)
      });

      const mRevealSpeech = await tts.generateSpeech(mRevealText, {
        voice,
        speed: ttsSpeed,
        mood: 'excited',
        outputFilePath: path.join(workDir, `cs_match_${i}_reveal.wav`)
      });

      const revealOffset = 0.35 + mIntroSpeech.durationSeconds + 0.18;
      const sceneDuration = revealOffset + 0.1 + mRevealSpeech.durationSeconds + 0.55;

      matchScenes.push({
        game,
        introText: mIntroText,
        introAudioPath: mIntroSpeech.filePath,
        introDuration: mIntroSpeech.durationSeconds,
        revealText: mRevealText,
        revealAudioPath: mRevealSpeech.filePath,
        revealDuration: mRevealSpeech.durationSeconds,
        revealOffset,
        sceneDuration,
        cardPngPath: path.join(workDir, `cs_card_${i}.png`),
        centerInfoPngPath: path.join(workDir, `cs_center_${i}.png`),
        stampPngPath: path.join(workDir, `cs_stamp_${i}.png`)
      });
    }

    const outroText = this.buildOutroSpeech();
    const outroSpeech = await tts.generateSpeech(outroText, {
      voice,
      speed: ttsSpeed,
      mood: 'excited',
      outputFilePath: path.join(workDir, 'cs_outro.wav')
    });

    // 2. Generate Visual Overlays
    notify(52, 'Generating match table & exact score overlays');

    const introHeroPng = path.join(workDir, 'cs_intro_table.png');
    await overlayGenerator.generateTableOverlay(
      input.games,
      input.targetDate,
      introHeroPng
    );

    const likeCalloutPng = path.join(workDir, 'cs_like_callout.png');
    await overlayGenerator.generateLikeCalloutOverlay(likeCalloutPng);

    const subscribeCalloutPng = path.join(workDir, 'cs_subscribe_callout.png');
    await overlayGenerator.generateSubscribeCalloutOverlay(subscribeCalloutPng);

    for (let i = 0; i < matchScenes.length; i++) {
      const m = matchScenes[i];
      await overlayGenerator.generateCorrectScoreMatchBaseOverlay(
        m.game,
        i + 1,
        matchScenes.length,
        m.cardPngPath
      );
      await overlayGenerator.generateCorrectScoreCenterInfoOverlay(
        m.game,
        m.centerInfoPngPath
      );
      await overlayGenerator.generateCorrectScoreStampOverlay(
        m.game.predictedHomeScore,
        m.game.predictedAwayScore,
        m.stampPngPath
      );
    }

    // 3. Timeline & Karaoke Subtitles
    const introDuration = Math.max(introSpeech.durationSeconds + 0.9, 3.6);
    const transDuration = Math.max(transSpeech.durationSeconds + 0.4, 2.0);
    const outroDuration = Math.max(outroSpeech.durationSeconds + 1.0, 2.8);
    const matchesTotalDuration = matchScenes.reduce((acc, s) => acc + s.sceneDuration, 0);
    const totalDuration = introDuration + transDuration + matchesTotalDuration + outroDuration;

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

    for (const m of matchScenes) {
      subtitleSegments.push({
        text: m.introText,
        start: subOffset + 0.35,
        end: subOffset + 0.35 + m.introDuration
      });
      subtitleSegments.push({
        text: m.revealText,
        start: subOffset + m.revealOffset + 0.1,
        end: subOffset + m.revealOffset + 0.1 + m.revealDuration
      });
      subOffset += m.sceneDuration;
    }

    subtitleSegments.push({
      text: outroText,
      start: subOffset,
      end: subOffset + outroSpeech.durationSeconds
    });

    const assSubtitlesPath = path.join(workDir, 'cs_subtitles.ass');
    this.generateAssSubtitles(subtitleSegments, assSubtitlesPath);

    // 4. Mix Master Audio
    notify(68, 'Mixing master audio track with SFX');
    const bgVideoPath = assetsManager.getAssetPath(
      input.backgroundVideo || DEFAULT_BACKGROUND_VIDEO
    );
    const bgAudioPath = assetsManager.getAssetPath(
      input.backgroundAudio || DEFAULT_BACKGROUND_AUDIO
    );
    const masterAudioPath = path.join(workDir, 'cs_master_audio.wav');

    await this.mixAudio({
      bgAudioPath,
      totalDuration,
      introAudioPath: introSpeech.filePath,
      introDuration,
      transAudioPath: transSpeech.filePath,
      transDuration,
      dingPath: soundEffects.ding,
      swooshPath: soundEffects.swoosh,
      matchScenes: matchScenes.map((m) => ({
        introAudioPath: m.introAudioPath,
        revealAudioPath: m.revealAudioPath,
        revealOffset: m.revealOffset,
        sceneDuration: m.sceneDuration
      })),
      outroAudioPath: outroSpeech.filePath,
      masterAudioPath
    });

    // 5. Render Final MP4
    notify(80, 'Rendering final correct score MP4 video');
    const outputVideoPath = path.join(workDir, `goalcast_cs_${input.jobId}.mp4`);

    await this.composeVideo({
      totalDuration,
      bgVideoPath,
      masterAudioPath,
      introHeroPng,
      introDuration,
      likeCalloutPng,
      subscribeCalloutPng,
      transDuration,
      matchScenes: matchScenes.map((m) => ({
        cardPngPath: m.cardPngPath,
        centerInfoPngPath: m.centerInfoPngPath,
        stampPngPath: m.stampPngPath,
        revealOffset: m.revealOffset,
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
      console.warn('[CorrectScoreVideoPipeline] Thumbnail extraction failed:', thumbErr);
      thumbnailPath = undefined;
    }

    notify(100, 'Correct score video generation complete!');
    return {
      videoPath: outputVideoPath,
      thumbnailPath,
      durationSeconds: Math.round(totalDuration)
    };
  }

  private mixAudio(params: {
    bgAudioPath: string;
    totalDuration: number;
    introAudioPath: string;
    introDuration: number;
    transAudioPath: string;
    transDuration: number;
    dingPath?: string;
    swooshPath: string;
    matchScenes: {
      introAudioPath: string;
      revealAudioPath: string;
      revealOffset: number;
      sceneDuration: number;
    }[];
    outroAudioPath: string;
    masterAudioPath: string;
  }): Promise<void> {
    return new Promise((resolve, reject) => {
      const command = ffmpeg();

      command.input(params.bgAudioPath).inputOptions(['-stream_loop -1']);
      command.input(params.introAudioPath);
      command.input(params.swooshPath);

      let inputCount = 3;
      const transVoiceIdx = inputCount++;
      command.input(params.transAudioPath);

      const hasDing = Boolean(params.dingPath && fs.existsSync(params.dingPath));
      let transDingIdx = -1;
      if (hasDing) {
        transDingIdx = inputCount++;
        command.input(params.dingPath!);
      }

      const matchInputs: {
        cardSwooshIdx: number;
        stampSfxIdx: number;
        introVoiceIdx: number;
        revealVoiceIdx: number;
      }[] = [];

      for (const m of params.matchScenes) {
        const cardSwooshIdx = inputCount++;
        command.input(params.swooshPath);

        const stampSfxIdx = inputCount++;
        command.input(hasDing ? params.dingPath! : params.swooshPath);

        const introVoiceIdx = inputCount++;
        command.input(m.introAudioPath);

        const revealVoiceIdx = inputCount++;
        command.input(m.revealAudioPath);

        matchInputs.push({ cardSwooshIdx, stampSfxIdx, introVoiceIdx, revealVoiceIdx });
      }

      const outroVoiceIdx = inputCount++;
      command.input(params.outroAudioPath);

      const filterSteps: string[] = [];
      const wholeSamples = Math.ceil(params.totalDuration * 44100);
      let currentOffset = 0.3;

      filterSteps.push(
        `[0:a]volume=0.20,atrim=0:${params.totalDuration},aformat=sample_rates=44100:channel_layouts=stereo[bgm]`
      );

      const introMs = Math.round(currentOffset * 1000);
      filterSteps.push(
        `[1:a]volume=1.5,aformat=sample_rates=44100:channel_layouts=stereo,adelay=${introMs}|${introMs},apad=whole_len=${wholeSamples}[intro_v]`
      );
      filterSteps.push(
        `[2:a]volume=1.0,aformat=sample_rates=44100:channel_layouts=stereo,adelay=0|0,apad=whole_len=${wholeSamples}[swoosh_0]`
      );
      currentOffset += params.introDuration;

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

      for (let i = 0; i < params.matchScenes.length; i++) {
        const m = params.matchScenes[i];
        const mi = matchInputs[i];

        const cardSwooshMs = Math.round(currentOffset * 1000);
        const introVoiceMs = Math.round((currentOffset + 0.35) * 1000);
        const revealTime = currentOffset + m.revealOffset;
        const stampSfxMs = Math.round(revealTime * 1000);
        const revealVoiceMs = Math.round((revealTime + 0.1) * 1000);

        filterSteps.push(
          `[${mi.cardSwooshIdx}:a]volume=0.95,aformat=sample_rates=44100:channel_layouts=stereo,adelay=${cardSwooshMs}|${cardSwooshMs},apad=whole_len=${wholeSamples}[card_swoosh_${i}]`
        );
        filterSteps.push(
          `[${mi.stampSfxIdx}:a]volume=0.88,aformat=sample_rates=44100:channel_layouts=stereo,adelay=${stampSfxMs}|${stampSfxMs},apad=whole_len=${wholeSamples}[stamp_sfx_${i}]`
        );
        filterSteps.push(
          `[${mi.introVoiceIdx}:a]volume=1.5,aformat=sample_rates=44100:channel_layouts=stereo,adelay=${introVoiceMs}|${introVoiceMs},apad=whole_len=${wholeSamples}[intro_v_${i}]`
        );
        filterSteps.push(
          `[${mi.revealVoiceIdx}:a]volume=1.5,aformat=sample_rates=44100:channel_layouts=stereo,adelay=${revealVoiceMs}|${revealVoiceMs},apad=whole_len=${wholeSamples}[reveal_v_${i}]`
        );

        currentOffset += m.sceneDuration;
      }

      const outroMs = Math.round(currentOffset * 1000);
      filterSteps.push(
        `[${outroVoiceIdx}:a]volume=1.5,aformat=sample_rates=44100:channel_layouts=stereo,adelay=${outroMs}|${outroMs},apad=whole_len=${wholeSamples}[outro_v]`
      );

      const mixInputs = ['[bgm]', '[intro_v]', '[swoosh_0]', '[trans_v]'];
      if (transDingIdx >= 0) mixInputs.push('[trans_ding]');
      for (let i = 0; i < params.matchScenes.length; i++) {
        mixInputs.push(
          `[card_swoosh_${i}]`,
          `[stamp_sfx_${i}]`,
          `[intro_v_${i}]`,
          `[reveal_v_${i}]`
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

  private composeVideo(params: {
    totalDuration: number;
    bgVideoPath: string;
    masterAudioPath: string;
    introHeroPng: string;
    introDuration: number;
    likeCalloutPng: string;
    subscribeCalloutPng: string;
    transDuration: number;
    matchScenes: {
      cardPngPath: string;
      centerInfoPngPath: string;
      stampPngPath: string;
      revealOffset: number;
      sceneDuration: number;
    }[];
    outroDuration: number;
    assSubtitlesPath: string;
    outputVideoPath: string;
  }): Promise<void> {
    return new Promise((resolve, reject) => {
      const command = ffmpeg();

      command.input(params.bgVideoPath).inputOptions(['-stream_loop -1']);
      command.input(params.masterAudioPath);
      command.input(params.introHeroPng);

      let overlayInputIdx = 3;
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

      const matchCardIndices: number[] = [];
      const matchCenterIndices: number[] = [];
      const matchStampIndices: number[] = [];
      for (const m of params.matchScenes) {
        matchCardIndices.push(overlayInputIdx++);
        command.input(m.cardPngPath);

        matchCenterIndices.push(overlayInputIdx++);
        command.input(m.centerInfoPngPath);

        matchStampIndices.push(overlayInputIdx++);
        command.input(m.stampPngPath);
      }

      const filters: string[] = [
        `[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1[bg]`
      ];

      let lastVideoStage = '[bg]';
      let currentTime = 0;

      // 1. Intro Hero Card
      const introStart = currentTime;
      const introEnd = introStart + params.introDuration;
      filters.push(
        `${lastVideoStage}[2:v]overlay=x='if(lt(t,${introStart + 0.4}), -w + w*(t-${introStart})/0.4, if(gt(t,${introEnd - 0.4}), (w*(t-(${introEnd - 0.4}))/0.4)*-1, (W-w)/2))':y='(H-h)/2':enable='between(t,${introStart},${introEnd})'[v_cs_intro]`
      );
      lastVideoStage = '[v_cs_intro]';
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
          `${lastVideoStage}[${likeCalloutInputIdx}:v]overlay=x='${likeX}':y='${likeY}':enable='between(t,${transStart},${transEnd})'[v_like]`
        );
        lastVideoStage = '[v_like]';
      }
      currentTime = transEnd;

      // 3. Per-Game Match Cards + Beat-2 Exact Score Gold Stamp
      const midwayMatchIndex = videoComposer.getMidwayMatchIndex(params.matchScenes.length);
      let midwaySubscribeStart = -1;

      for (let i = 0; i < params.matchScenes.length; i++) {
        const m = params.matchScenes[i];
        const cardIdx = matchCardIndices[i];
        const centerIdx = matchCenterIndices[i];
        const stampIdx = matchStampIndices[i];
        const matchStart = currentTime;
        const matchEnd = matchStart + m.sceneDuration;
        const revealTime = matchStart + m.revealOffset;
        const centerExitDur = 0.22;
        const centerExitEnd = Number((revealTime + centerExitDur).toFixed(3));
        const scoreEnterStart = Number((revealTime + 0.06).toFixed(3));
        const scoreEnterDur = 0.26;
        const scoreEnterEnd = Number((scoreEnterStart + scoreEnterDur).toFixed(3));

        if (i === midwayMatchIndex) {
          midwaySubscribeStart = matchStart + 0.35;
        }

        const anim = videoComposer.buildMatchOverlayExpressions(matchStart, matchEnd, scoreEnterStart);
        const floatExpr = `sin((t-${matchStart})*2.2)*5`;

        // Center info moves in lockstep with card, then slides UPWARDS (-105px) and vanishes on reveal
        const centerY = `if(lt(t,${revealTime}), (H-h)/2 + ${floatExpr}, (H-h)/2 + ${floatExpr} - 105*pow((t-${revealTime})/${centerExitDur}, 2))`;

        // Exact score ("2-1" white text) rises cleanly from below (+105px -> 0px) into the center
        const scoreY = `if(lt(t,${scoreEnterEnd}), (H-h)/2 + 105*pow(1 - (t-${scoreEnterStart})/${scoreEnterDur}, 3) + ${floatExpr}, (H-h)/2 + ${floatExpr})`;

        filters.push(
          `${lastVideoStage}[${cardIdx}:v]overlay=x='${anim.cardX}':y='${anim.cardY}':enable='between(t,${matchStart},${matchEnd})'[v_cscard_${i}]`,
          `[v_cscard_${i}][${centerIdx}:v]overlay=x='${anim.cardX}':y='${centerY}':enable='between(t,${matchStart},${centerExitEnd})'[v_cscenter_${i}]`,
          `[v_cscenter_${i}][${stampIdx}:v]overlay=x='${anim.predX}':y='${scoreY}':enable='between(t,${scoreEnterStart},${matchEnd})'[v_csmatch_${i}]`
        );
        lastVideoStage = `[v_csmatch_${i}]`;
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
Style: Default,Arial,62,&H00F8FAFC,&H0024BFFA,&H000F172A,&H80000000,-1,0,0,0,100,100,1,0,1,6,2,8,60,60,165,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

    const events: string[] = [];
    for (const seg of segments) {
      const words = seg.text.trim().split(/\s+/).filter(Boolean);
      if (words.length === 0) continue;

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
            const wDurCs = Math.max(5, Math.round(((w.length / chunkChars) * chunkDur) * 100));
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

export const correctScoreVideoPipeline = new CorrectScoreVideoPipeline();
