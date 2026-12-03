import path from 'path';
import fs from 'fs';
import os from 'os';
import ffmpeg from 'fluent-ffmpeg';
import { assetsManager } from './assetsManager';
import { overlayGenerator, OverlayGameData } from './overlayGenerator';
import { getTTSService } from '../tts/ttsFactory';
import { DEFAULT_TTS_SPEED, DEFAULT_VOICE_ACTOR } from '../../constants/videoDefaults';

// Configure ffmpeg & ffprobe paths
try {
  const ffmpegInstaller = require('@ffmpeg-installer/ffmpeg');
  const ffprobeInstaller = require('@ffprobe-installer/ffprobe');
  if (ffmpegInstaller?.path) ffmpeg.setFfmpegPath(ffmpegInstaller.path);
  if (ffprobeInstaller?.path) ffmpeg.setFfprobePath(ffprobeInstaller.path);
} catch (e) {
  console.warn('[VideoComposer] Could not set ffmpeg binary from installer package:', e);
}

export interface VideoComposerInput {
  jobId: string;
  targetDate: string;
  games: OverlayGameData[];
  backgroundVideo?: string;
  backgroundAudio?: string;
  voiceActor?: string;
  customIntroSpeech?: string;
  thumbnailTimestamp?: number;
  previousWonGroup?: {
    games: OverlayGameData[];
  };
  onProgress?: (percent: number, step: string) => void;
}

export interface VideoComposerResult {
  videoPath: string;
  thumbnailPath?: string;
  durationSeconds: number;
}

export class VideoComposer {
  /**
   * Builds the spoken prediction reveal sentence for a match.
   * - With a user/AI reason: "we expect {prediction} because {reason}"
   * - Without a reason: "{prediction} stands out as the strongest outcome(s)."
   */
  public buildMatchPredictionSpeech(
    selections: { code: string; label: string; spokenText: string }[] = [],
    reason?: string
  ): string {
    let predSpoken = 'Both teams to score';
    const hasMultiple = selections.length >= 2;

    if (hasMultiple) {
      const spoken1 = selections[0].spokenText || selections[0].label || selections[0].code;
      const spoken2 = selections[1].spokenText || selections[1].label || selections[1].code;
      predSpoken = `${spoken1} and ${spoken2}`;
    } else if (selections.length === 1) {
      predSpoken = selections[0].spokenText || selections[0].label || selections[0].code;
    }

    const trimmedReason = (reason || '').trim().replace(/^because\s+/i, '').trim();
    if (trimmedReason.length > 0) {
      const punctuated = /[.!?]$/.test(trimmedReason) ? trimmedReason : `${trimmedReason}.`;
      return `We expect ${predSpoken} because ${punctuated}`;
    }

    return hasMultiple
      ? `${predSpoken} stand out as the strongest outcomes.`
      : `${predSpoken} stands out as the strongest outcome.`;
  }

  /**
   * Builds smooth FFmpeg overlay x/y animation expressions for each match scene:
   * - Card: cubic ease-out slide-in (0.38s), subtle alive float (±5px), cubic ease-in exit (0.32s)
   * - Pick Stamp (two-beat reveal): elastic pop-in overshoot (+85px -> -14px -> 0px) at predRevealTime,
   *   then floats and exits in exact lockstep with the match card.
   */
  public buildMatchOverlayExpressions(
    matchStart: number,
    matchEnd: number,
    predRevealTime: number
  ): { cardX: string; cardY: string; predX: string; predY: string } {
    const enterDur = 0.38;
    const exitDur = 0.32;
    const enterEnd = Number((matchStart + enterDur).toFixed(3));
    const exitStart = Number((matchEnd - exitDur).toFixed(3));
    const popPhase1End = Number((predRevealTime + 0.18).toFixed(3));
    const popPhase2End = Number((predRevealTime + 0.30).toFixed(3));

    const floatExpr = `sin((t-${matchStart})*2.2)*5`;

    const cardX = `if(lt(t,${enterEnd}), -w + (W/2 + w/2)*(1 - pow(1 - (t-${matchStart})/${enterDur}, 3)), if(gt(t,${exitStart}), (W-w)/2 + (W/2 + w/2)*pow((t-${exitStart})/${exitDur}, 3), (W-w)/2))`;
    const cardY = `(H-h)/2 + ${floatExpr}`;

    const predX = `if(gt(t,${exitStart}), (W-w)/2 + (W/2 + w/2)*pow((t-${exitStart})/${exitDur}, 3), (W-w)/2)`;
    const predY = `if(lt(t,${popPhase1End}), (H-h)/2 + 85 - 99*(1 - pow(1 - (t-${predRevealTime})/0.18, 3)), if(lt(t,${popPhase2End}), (H-h)/2 - 14*(1 - (t-${popPhase1End})/0.12), (H-h)/2 + ${floatExpr}))`;

    return { cardX, cardY, predX, predY };
  }

  /**
   * Returns the 0-based index of the midway match where the dangling Subscribe
   * callout should appear (e.g. 8 games -> index 3 / Match 4; 5 games -> index 2 / Match 3).
   */
  public getMidwayMatchIndex(totalGames: number): number {
    if (totalGames <= 0) return -1;
    return Math.ceil(totalGames / 2) - 1;
  }

  private formatDisplayDate(dateStr: string): string {
    try {
      const d = new Date(dateStr.includes('T') ? dateStr : `${dateStr}T00:00:00`);
      if (isNaN(d.getTime())) return dateStr.replace(/,/g, '');
      const formatted = d.toLocaleDateString('en-US', {
        weekday: 'long',
        day: 'numeric',
        month: 'long'
      });
      return formatted.replace(/,/g, '');
    } catch {
      return dateStr.replace(/,/g, '');
    }
  }

  async renderVideo(input: VideoComposerInput): Promise<VideoComposerResult> {
    const notify = (pct: number, msg: string) => {
      console.log(`[VideoComposer ${input.jobId}] ${pct}%: ${msg}`);
      input.onProgress?.(pct, msg);
    };

    notify(5, 'Initializing temporary render workspace');
    const workDir = path.join(os.tmpdir(), 'goalcast_render', input.jobId);
    if (!fs.existsSync(workDir)) fs.mkdirSync(workDir, { recursive: true });

    const formattedDate = this.formatDisplayDate(input.targetDate);
    const tts = getTTSService();
    const voice = input.voiceActor || DEFAULT_VOICE_ACTOR;
    const soundEffects = assetsManager.getSoundEffects();

    // 1. Generate Voice Audio Clips & Measure Timelines
    notify(15, `Synthesizing voice actor speech clips (${tts.providerName}, speed ${DEFAULT_TTS_SPEED}x)`);
    const ttsSpeed = DEFAULT_TTS_SPEED;

    // Speech 1: Optional Custom Opening Speech + Intro (spoken with excited, upbeat delivery)
    const baseIntroText = `Here comes our best ${input.games.length} analysis for the football games going on on ${formattedDate}!`;
    const customIntro = (input.customIntroSpeech || '').trim();
    const introText = customIntro
      ? `${customIntro}${/[.!?]$/.test(customIntro) ? '' : '!'} ${baseIntroText}`
      : baseIntroText;
    const introAudioPath = path.join(workDir, 'speech_intro.wav');
    const introSpeech = await tts.generateSpeech(introText, {
      voice,
      speed: ttsSpeed,
      mood: 'excited',
      outputFilePath: introAudioPath
    });

    // Optional Speech 2: Celebration recap
    let celebrationSpeech: { durationSeconds: number; filePath: string } | null = null;
    let celebrationAudioPath = '';
    if (input.previousWonGroup && input.previousWonGroup.games.length > 0) {
      celebrationAudioPath = path.join(workDir, 'speech_celebration.wav');
      celebrationSpeech = await tts.generateSpeech(
        'Congratulations everyone! Our last analysis was a success! We nailed every single call!',
        { voice, speed: ttsSpeed, outputFilePath: celebrationAudioPath }
      );
    }

    // Speech 3: Transition
    const transText = "Like and save this video if you find it helpful — let's dive in!";
    const transAudioPath = path.join(workDir, 'speech_transition.wav');
    const transSpeech = await tts.generateSpeech(transText, {
      voice,
      speed: ttsSpeed,
      outputFilePath: transAudioPath
    });

    // Speech 4: Match Predictions (Split: Match Announcement + Prediction Reveal)
    notify(30, 'Generating speech for each match prediction');
    const matchIntroSpeeches: { durationSeconds: number; filePath: string }[] = [];
    const matchPredSpeeches: { durationSeconds: number; filePath: string }[] = [];

    for (let i = 0; i < input.games.length; i++) {
      const g = input.games[i];
      const selections = g.selections || [];

      const predText = this.buildMatchPredictionSpeech(selections, g.reason);
      if (selections.length >= 2) {
        console.log(
          `[VideoComposer] 🎙️ Match ${i + 1} (${g.homeTeam} vs ${g.awayTeam}): 2 predictions spoken => "${predText}"`
        );
      }

      // 4a. Match Announcement (Spoken as game box slides in)
      const introText = `Match ${i + 1}, ${g.homeTeam} versus ${g.awayTeam}.`;
      const introAudioPath = path.join(workDir, `speech_match_${i + 1}_intro.wav`);
      const introSpeech = await tts.generateSpeech(introText, {
        voice,
        speed: ttsSpeed,
        outputFilePath: introAudioPath
      });
      matchIntroSpeeches.push(introSpeech);

      // 4b. Prediction Text (Spoken when prediction text reveals on video)
      const predAudioPath = path.join(workDir, `speech_match_${i + 1}_pred.wav`);
      const predSpeech = await tts.generateSpeech(predText, {
        voice,
        speed: ttsSpeed,
        outputFilePath: predAudioPath
      });
      matchPredSpeeches.push(predSpeech);
    }

    // Speech 5: Outro
    const outroAudioPath = path.join(workDir, 'speech_outro.wav');
    const outroSpeech = await tts.generateSpeech(
      'Like, share and subscribe to get more daily analysis.',
      { voice, speed: ttsSpeed, outputFilePath: outroAudioPath }
    );

    // 2. Generate Graphic Overlays (PNGs)
    notify(45, 'Rendering high-resolution visual cards and graphics');
    const tableIntroPng = path.join(workDir, 'overlay_table_intro.png');
    await overlayGenerator.generateTableOverlay(input.games, input.targetDate, tableIntroPng);

    let celebrationTablePng = '';
    if (input.previousWonGroup && input.previousWonGroup.games.length > 0) {
      celebrationTablePng = path.join(workDir, 'overlay_celebration.png');
      await overlayGenerator.generateCelebrationTableOverlay(
        input.previousWonGroup.games,
        celebrationTablePng
      );
    }

    // Generate Big Facebook Like Callout PNG for the transition beat
    const likeCalloutPng = path.join(workDir, 'overlay_like_callout.png');
    await overlayGenerator.generateLikeCalloutOverlay(likeCalloutPng);

    // Generate Dangling Subscribe Callout PNG for the midway prediction beat (5s duration)
    const subscribeCalloutPng = path.join(workDir, 'overlay_subscribe_callout.png');
    await overlayGenerator.generateSubscribeCalloutOverlay(subscribeCalloutPng);

    // Generate Single Game Section Box + Dedicated Prediction Banner for each match
    const matchCardPngs: string[] = [];
    const matchPredPngs: string[] = [];
    for (let i = 0; i < input.games.length; i++) {
      const g = input.games[i];
      const selections = g.selections || [];

      // Display predictions as "{prediction 1} & {prediction 2}" if 2 predictions exist
      let predLabel = 'Both Teams to Score';
      if (selections.length >= 2) {
        const label1 = selections[0].label || selections[0].code;
        const label2 = selections[1].label || selections[1].code;
        predLabel = `${label1} & ${label2}`;
        console.log(
          `[VideoComposer] 🖼️ Match ${i + 1} (${g.homeTeam} vs ${g.awayTeam}): 2 predictions banner => "${predLabel}"`
        );
      } else if (selections.length === 1) {
        predLabel = selections[0].label || selections[0].code;
      }

      const cardPath = path.join(workDir, `overlay_match_${i + 1}_card.png`);
      const predPath = path.join(workDir, `overlay_match_${i + 1}_pred.png`);

      await overlayGenerator.generateMatchCardOverlay(
        g,
        i + 1,
        input.games.length,
        cardPath
      );
      matchCardPngs.push(cardPath);

      await overlayGenerator.generatePredictionOverlay(
        predLabel,
        predPath
      );
      matchPredPngs.push(predPath);
    }

    // 3. Compute Scene Durations & Match Timelines
    const introDuration = Math.max(3.5, introSpeech.durationSeconds + 1.0);
    const celebrationDuration = celebrationSpeech
      ? Math.max(4.0, celebrationSpeech.durationSeconds + 1.2)
      : 0;
    const transDuration = Math.max(2.0, transSpeech.durationSeconds + 0.5);

    interface MatchSceneTimeline {
      introAudioPath: string;
      predAudioPath: string;
      cardPngPath: string;
      predPngPath: string;
      predRevealOffset: number;
      sceneDuration: number;
    }

    const matchScenes: MatchSceneTimeline[] = [];
    for (let i = 0; i < input.games.length; i++) {
      const introDur = matchIntroSpeeches[i].durationSeconds;
      const predDur = matchPredSpeeches[i].durationSeconds;
      const predRevealOffset = Math.max(2.2, 0.35 + introDur + 0.25);
      const sceneDuration = predRevealOffset + predDur + 1.1;

      matchScenes.push({
        introAudioPath: matchIntroSpeeches[i].filePath,
        predAudioPath: matchPredSpeeches[i].filePath,
        cardPngPath: matchCardPngs[i],
        predPngPath: matchPredPngs[i],
        predRevealOffset,
        sceneDuration
      });
    }

    const outroDuration = Math.max(4.0, outroSpeech.durationSeconds + 1.0);

    const totalDuration =
      introDuration +
      celebrationDuration +
      transDuration +
      matchScenes.reduce((acc, m) => acc + m.sceneDuration, 0) +
      outroDuration;

    notify(60, `Timeline prepared. Total duration: ${totalDuration.toFixed(1)}s. Assembling master video.`);

    // 4. Resolve Background Video & Audio
    const bgVideoName = input.backgroundVideo || 'background_video_1.mp4';
    const bgAudioName = input.backgroundAudio || 'background_track_1.mp3';
    let bgVideoPath = assetsManager.getAssetPath(bgVideoName);
    let bgAudioPath = assetsManager.getAssetPath(bgAudioName);

    // Fallbacks if files not found
    if (!fs.existsSync(bgVideoPath)) {
      const available = assetsManager.getAvailableBackgroundVideos();
      if (available.length > 0) bgVideoPath = available[0].path;
    }
    if (!fs.existsSync(bgAudioPath)) {
      const available = assetsManager.getAvailableBackgroundAudio();
      if (available.length > 0) bgAudioPath = available[0].path;
    }

    const outputVideoPath = path.join(workDir, `final_goalcast_${input.jobId}.mp4`);

    // 4b. Generate Synchronized Top-Karaoke Subtitles (.ass)
    notify(65, 'Generating synchronized top karaoke subtitles');
    const spokenPhrases: { text: string; startTime: number; duration: number; marginV?: number }[] = [];
    let phraseOffset = 0.3; // matches initial audio delay

    // Celebration speech FIRST (if previous game group was a hit)
    if (celebrationSpeech) {
      spokenPhrases.push({
        text: 'Congratulations everyone! Our last analysis was a success! We nailed every single call!',
        startTime: phraseOffset,
        duration: celebrationSpeech.durationSeconds,
        marginV: 100
      });
      phraseOffset += celebrationDuration;
    }

    // Intro speech (after celebration if present, otherwise first)
    spokenPhrases.push({
      text: introText,
      startTime: phraseOffset,
      duration: introSpeech.durationSeconds,
      marginV: 100
    });
    phraseOffset += introDuration;

    // Transition speech
    spokenPhrases.push({
      text: transText,
      startTime: phraseOffset,
      duration: transSpeech.durationSeconds,
      marginV: 100
    });
    phraseOffset += transDuration;

    // Match speeches (Intro announcement + Prediction reveal)
    for (let i = 0; i < input.games.length; i++) {
      const g = input.games[i];
      const m = matchScenes[i];
      const selections = g.selections || [];

      const matchPredText = this.buildMatchPredictionSpeech(selections, g.reason);

      const matchIntroText = `Match ${i + 1}, ${g.homeTeam} versus ${g.awayTeam}.`;
      spokenPhrases.push({
        text: matchIntroText,
        startTime: phraseOffset + 0.35,
        duration: matchIntroSpeeches[i].durationSeconds,
        marginV: 100
      });

      const predRevealTime = phraseOffset + m.predRevealOffset;
      spokenPhrases.push({
        text: matchPredText,
        startTime: predRevealTime + 0.1,
        duration: matchPredSpeeches[i].durationSeconds,
        marginV: 100
      });

      phraseOffset += m.sceneDuration;
    }

    // Outro speech
    spokenPhrases.push({
      text: 'Like, share and subscribe to get more daily analysis.',
      startTime: phraseOffset,
      duration: outroSpeech.durationSeconds,
      marginV: 100
    });

    const assSubtitlesPath = path.join(workDir, 'subtitles_karaoke.ass');
    this.generateKaraokeAssFile(spokenPhrases, assSubtitlesPath);

    // 5. Build Combined Audio Track
    notify(70, 'Mixing voice track, sound effects, and background beat');
    const masterAudioPath = path.join(workDir, 'master_audio.wav');
    await this.assembleAudioTrack({
      workDir,
      masterAudioPath,
      totalDuration,
      introAudioPath,
      introDuration,
      celebrationAudioPath,
      celebrationDuration,
      celebrationSfxPath: soundEffects.celebration,
      transAudioPath,
      transDuration,
      transDingPath: fs.existsSync(soundEffects.ding) ? soundEffects.ding : undefined,
      matchScenes,
      outroAudioPath,
      swooshPath: soundEffects.swoosh,
      bgAudioPath
    });

    // 6. Render Video with Background Loop and Animated Graphic Overlays
    notify(85, 'Encoding 9:16 vertical video with FFmpeg');
    await this.composeVideoWithOverlays({
      totalDuration,
      bgVideoPath,
      masterAudioPath,
      tableIntroPng,
      introDuration,
      celebrationTablePng,
      celebrationDuration,
      likeCalloutPng,
      subscribeCalloutPng,
      matchScenes,
      transDuration,
      outroDuration,
      assSubtitlesPath,
      outputVideoPath
    });

    // 7. Extract Thumbnail at thumbnailTimestamp if specified
    const thumbnailPath = path.join(workDir, 'thumbnail.jpg');
    try {
      const requestedTime = typeof input.thumbnailTimestamp === 'number' ? input.thumbnailTimestamp : 3.0;
      // If requested time exceeds video bounds (e.g. 47s on a 30s video), clamp to the active content window
      // before outro begins (totalDuration - outroDuration - 1.0) so the thumbnail always captures a prediction card
      const maxThumbTime = Math.max(1.5, totalDuration - outroDuration - 1.0);
      const thumbTime = requestedTime > totalDuration - 2.0
        ? maxThumbTime
        : Math.max(1.0, requestedTime);
      await this.extractThumbnail(outputVideoPath, thumbTime, thumbnailPath);
    } catch (e: any) {
      console.warn('[VideoComposer] Could not extract thumbnail frame:', e.message);
    }

    notify(100, 'Video generation completed successfully');
    return {
      videoPath: outputVideoPath,
      thumbnailPath: fs.existsSync(thumbnailPath) ? thumbnailPath : undefined,
      durationSeconds: totalDuration
    };
  }

  /**
   * Extract a single JPEG frame at a specific timestamp for thumbnail cover
   */
  private extractThumbnail(
    videoPath: string,
    timestampSeconds: number,
    outputPath: string
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      ffmpeg(videoPath)
        .seekInput(Math.max(0, timestampSeconds))
        .frames(1)
        .output(outputPath)
        .on('end', () => resolve())
        .on('error', (err) => reject(err))
        .run();
    });
  }

  /**
   * Mix all voice clips, swoosh sound effects, celebration sound, and background music
   */
  private assembleAudioTrack(params: {
    workDir: string;
    masterAudioPath: string;
    totalDuration: number;
    introAudioPath: string;
    introDuration: number;
    celebrationAudioPath: string;
    celebrationDuration: number;
    celebrationSfxPath: string;
    transAudioPath: string;
    transDuration: number;
    transDingPath?: string;
    matchScenes: {
      introAudioPath: string;
      predAudioPath: string;
      predRevealOffset: number;
      sceneDuration: number;
    }[];
    outroAudioPath: string;
    swooshPath: string;
    bgAudioPath: string;
  }): Promise<void> {
    return new Promise((resolve, reject) => {
      const command = ffmpeg();

      // Input 0: Background music (looped)
      command.input(params.bgAudioPath).inputOptions(['-stream_loop -1']);

      // Voice inputs and SFX
      command.input(params.introAudioPath); // Input 1: intro voice
      command.input(params.swooshPath);     // Input 2: swoosh SFX

      let inputCount = 3;

      let celebrationVoiceIdx = -1;
      let celebrationSfxIdx = -1;
      if (params.celebrationDuration > 0 && fs.existsSync(params.celebrationAudioPath)) {
        celebrationVoiceIdx = inputCount++;
        command.input(params.celebrationAudioPath);
        celebrationSfxIdx = inputCount++;
        command.input(params.celebrationSfxPath);
      }

      const transVoiceIdx = inputCount++;
      command.input(params.transAudioPath);

      let transDingIdx = -1;
      if (params.transDingPath && fs.existsSync(params.transDingPath)) {
        transDingIdx = inputCount++;
        command.input(params.transDingPath);
      }

      interface MatchAudioInputs {
        cardSwooshIdx: number;
        revealSfxIdx: number;
        introVoiceIdx: number;
        predVoiceIdx: number;
      }

      const matchInputs: MatchAudioInputs[] = [];
      for (const m of params.matchScenes) {
        const cardSwooshIdx = inputCount++;
        command.input(params.swooshPath);

        const revealSfxIdx = inputCount++;
        command.input(params.swooshPath);

        const introVoiceIdx = inputCount++;
        command.input(m.introAudioPath);

        const predVoiceIdx = inputCount++;
        command.input(m.predAudioPath);

        matchInputs.push({ cardSwooshIdx, revealSfxIdx, introVoiceIdx, predVoiceIdx });
      }

      const outroVoiceIdx = inputCount++;
      command.input(params.outroAudioPath);

      // Compute timeline offsets
      let currentOffset = 0.3; // start intro speech at 0.3s after initial swoosh
      const filterSteps: string[] = [];
      const wholeSamples = Math.ceil(params.totalDuration * 44100);

      // 1. Background music at low volume (volume=0.20)
      filterSteps.push(
        `[0:a]volume=0.20,atrim=0:${params.totalDuration},aformat=sample_rates=44100:channel_layouts=stereo[bgm]`
      );

      // 2. Celebration FIRST (if previous game group was a hit)
      if (celebrationVoiceIdx >= 0) {
        const celebMs = Math.round(currentOffset * 1000);
        filterSteps.push(
          `[${celebrationVoiceIdx}:a]volume=1.5,aformat=sample_rates=44100:channel_layouts=stereo,adelay=${celebMs}|${celebMs},apad=whole_len=${wholeSamples}[celeb_v]`
        );
        filterSteps.push(
          `[${celebrationSfxIdx}:a]volume=1.1,aformat=sample_rates=44100:channel_layouts=stereo,adelay=${celebMs}|${celebMs},apad=whole_len=${wholeSamples}[celeb_sfx]`
        );
        currentOffset += params.celebrationDuration;
      }

      // 3. Intro voice & swoosh (follows celebration if present, otherwise starts at 0s)
      const introMs = Math.round(currentOffset * 1000);
      const introSwooshMs = Math.max(0, introMs - 300);
      filterSteps.push(
        `[1:a]volume=1.5,aformat=sample_rates=44100:channel_layouts=stereo,adelay=${introMs}|${introMs},apad=whole_len=${wholeSamples}[intro_v]`
      );
      filterSteps.push(
        `[2:a]volume=1.0,aformat=sample_rates=44100:channel_layouts=stereo,adelay=${introSwooshMs}|${introSwooshMs},apad=whole_len=${wholeSamples}[swoosh_0]`
      );

      currentOffset += params.introDuration;

      // 4. Transition voice + ding SFX for Facebook Like callout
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

      // 5. Match voices & swooshes (Card enter swoosh -> Match intro announcement -> Prediction announcement without reveal swoosh)
      for (let i = 0; i < params.matchScenes.length; i++) {
        const m = params.matchScenes[i];
        const mi = matchInputs[i];

        const cardSwooshMs = Math.round(currentOffset * 1000);
        const introVoiceMs = Math.round((currentOffset + 0.35) * 1000);
        const predRevealTime = currentOffset + m.predRevealOffset;
        const predRevealMs = Math.round(predRevealTime * 1000);
        const predVoiceMs = Math.round((predRevealTime + 0.1) * 1000);

        // Swoosh as card slides in
        filterSteps.push(
          `[${mi.cardSwooshIdx}:a]volume=0.95,aformat=sample_rates=44100:channel_layouts=stereo,adelay=${cardSwooshMs}|${cardSwooshMs},apad=whole_len=${wholeSamples}[card_swoosh_${i}]`
        );
        // Crisp higher-pitched pop-whoosh SFX as the pick badge stamps in (two-beat reveal)
        filterSteps.push(
          `[${mi.revealSfxIdx}:a]asetrate=44100*1.28,aresample=44100,volume=0.52,aformat=sample_rates=44100:channel_layouts=stereo,adelay=${predRevealMs}|${predRevealMs},apad=whole_len=${wholeSamples}[reveal_sfx_${i}]`
        );
        // Match announcement voice
        filterSteps.push(
          `[${mi.introVoiceIdx}:a]volume=1.5,aformat=sample_rates=44100:channel_layouts=stereo,adelay=${introVoiceMs}|${introVoiceMs},apad=whole_len=${wholeSamples}[intro_v_${i}]`
        );
        // Prediction voice (revealed right on the pick stamp)
        filterSteps.push(
          `[${mi.predVoiceIdx}:a]volume=1.5,aformat=sample_rates=44100:channel_layouts=stereo,adelay=${predVoiceMs}|${predVoiceMs},apad=whole_len=${wholeSamples}[pred_v_${i}]`
        );

        currentOffset += m.sceneDuration;
      }

      // 6. Outro voice
      const outroMs = Math.round(currentOffset * 1000);
      filterSteps.push(
        `[${outroVoiceIdx}:a]volume=1.5,aformat=sample_rates=44100:channel_layouts=stereo,adelay=${outroMs}|${outroMs},apad=whole_len=${wholeSamples}[outro_v]`
      );

      // Collect all audio labels for amix
      const mixInputs = ['[bgm]', '[intro_v]', '[swoosh_0]'];
      if (celebrationVoiceIdx >= 0) {
        mixInputs.push('[celeb_v]', '[celeb_sfx]');
      }
      mixInputs.push('[trans_v]');
      if (transDingIdx >= 0) {
        mixInputs.push('[trans_ding]');
      }
      for (let i = 0; i < params.matchScenes.length; i++) {
        mixInputs.push(`[card_swoosh_${i}]`, `[reveal_sfx_${i}]`, `[intro_v_${i}]`, `[pred_v_${i}]`);
      }
      mixInputs.push('[outro_v]');

      // Mix without dropout volume renormalization, normalized with EBU R128 loudnorm for 100% uniform audio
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

  /**
   * Render video background loop + animated sliding overlays
   */
  private composeVideoWithOverlays(params: {
    totalDuration: number;
    bgVideoPath: string;
    masterAudioPath: string;
    tableIntroPng: string;
    introDuration: number;
    celebrationTablePng?: string;
    celebrationDuration: number;
    likeCalloutPng?: string;
    subscribeCalloutPng?: string;
    matchScenes: {
      cardPngPath: string;
      predPngPath: string;
      predRevealOffset: number;
      sceneDuration: number;
    }[];
    transDuration: number;
    outroDuration: number;
    assSubtitlesPath?: string;
    outputVideoPath: string;
  }): Promise<void> {
    return new Promise((resolve, reject) => {
      const command = ffmpeg();

      // Input 0: Background video loop
      command.input(params.bgVideoPath).inputOptions(['-stream_loop -1']);

      // Input 1: Master audio
      command.input(params.masterAudioPath);

      // Input 2: Intro Table PNG
      command.input(params.tableIntroPng);

      let overlayInputIdx = 3;
      let celebInputIdx = -1;
      let confettiInputIdx = -1;
      if (params.celebrationDuration > 0 && params.celebrationTablePng && fs.existsSync(params.celebrationTablePng)) {
        celebInputIdx = overlayInputIdx++;
        command.input(params.celebrationTablePng);

        const confettiVideoPath = assetsManager.getAssetPath('confetti_splash.mp4');
        if (fs.existsSync(confettiVideoPath)) {
          confettiInputIdx = overlayInputIdx++;
          command.input(confettiVideoPath);
        }
      }

      let likeCalloutInputIdx = -1;
      if (params.likeCalloutPng && fs.existsSync(params.likeCalloutPng)) {
        likeCalloutInputIdx = overlayInputIdx++;
        command.input(params.likeCalloutPng);
      }

      let subscribeCalloutInputIdx = -1;
      if (params.subscribeCalloutPng && fs.existsSync(params.subscribeCalloutPng)) {
        subscribeCalloutInputIdx = overlayInputIdx++;
        command.input(params.subscribeCalloutPng);
      }

      const matchCardIndices: number[] = [];
      const matchPredIndices: number[] = [];
      for (const m of params.matchScenes) {
        matchCardIndices.push(overlayInputIdx++);
        command.input(m.cardPngPath);

        matchPredIndices.push(overlayInputIdx++);
        command.input(m.predPngPath);
      }

      // Filter Complex:
      // 1. Scale and crop video to 1080x1920 (9:16 portrait)
      const filters: string[] = [
        `[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1[bg]`
      ];

      let lastVideoStage = '[bg]';
      let currentTime = 0;

      // Celebration table FIRST (if previous game group was a hit)
      if (celebInputIdx >= 0) {
        const celebStart = currentTime;
        const celebEnd = celebStart + params.celebrationDuration;
        filters.push(
          `${lastVideoStage}[${celebInputIdx}:v]overlay=x='if(lt(t,${celebStart + 0.4}), -w + w*(t-${celebStart})/0.4, if(gt(t,${celebEnd - 0.4}), (w*(t-(${celebEnd-0.4}))/0.4)*-1, (W-w)/2))':y='(H-h)/2':enable='between(t,${celebStart},${celebEnd})'[v_celeb]`
        );
        lastVideoStage = '[v_celeb]';

        // Animated Confetti Splash overlay bursting once across the screen over the winning games
        if (confettiInputIdx >= 0) {
          filters.push(
            `[${confettiInputIdx}:v]colorkey=0x000000:0.1:0.1,setpts=PTS-STARTPTS+${celebStart}/TB[confetti_keyed]`,
            `${lastVideoStage}[confetti_keyed]overlay=x=0:y=0:eof_action=pass:enable='between(t,${celebStart},${celebEnd})'[v_celeb_confetti]`
          );
          lastVideoStage = '[v_celeb_confetti]';
        }

        currentTime = celebEnd;
      }

      // Intro table: slides in from left (0.4s), stays until introDuration, slides out to left
      const introStart = currentTime;
      const introEnd = introStart + params.introDuration;
      filters.push(
        `${lastVideoStage}[2:v]overlay=x='if(lt(t,${introStart + 0.4}), -w + w*(t-${introStart})/0.4, if(gt(t,${introEnd - 0.4}), (w*(t-(${introEnd-0.4}))/0.4)*-1, (W-w)/2))':y='(H-h)/2':enable='between(t,${introStart},${introEnd})'[v_intro]`
      );
      lastVideoStage = '[v_intro]';
      currentTime = introEnd;

      // Transition beat: Glowing blue thumbs-up pops in and bounces energetically + ding SFX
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

      // Match cards sequence (Game section box slides in, then prediction text reveals below it)
      const midwayMatchIndex = this.getMidwayMatchIndex(params.matchScenes.length);
      let midwaySubscribeStart = -1;

      for (let i = 0; i < params.matchScenes.length; i++) {
        const m = params.matchScenes[i];
        const cardInputIdx = matchCardIndices[i];
        const predInputIdx = matchPredIndices[i];
        const matchStart = currentTime;
        const matchEnd = matchStart + m.sceneDuration;
        const predRevealTime = matchStart + m.predRevealOffset;
        const cardStage = `[v_card_${i}]`;
        const nextStage = `[v_match_${i}]`;

        if (i === midwayMatchIndex) {
          midwaySubscribeStart = matchStart + 0.35;
        }

        const anim = this.buildMatchOverlayExpressions(matchStart, matchEnd, predRevealTime);

        // 1. Single game section box + top progress bar: smooth cubic ease-out slide-in, gentle alive float, cubic ease-in exit
        filters.push(
          `${lastVideoStage}[${cardInputIdx}:v]overlay=x='${anim.cardX}':y='${anim.cardY}':enable='between(t,${matchStart},${matchEnd})'${cardStage}`
        );

        // 2. Two-beat pick stamp banner: elastic spring pop-in at predRevealTime, floats & exits in lockstep with card
        filters.push(
          `${cardStage}[${predInputIdx}:v]overlay=x='${anim.predX}':y='${anim.predY}':enable='between(t,${predRevealTime},${matchEnd})'${nextStage}`
        );

        lastVideoStage = nextStage;
        currentTime = matchEnd;
      }

      // 2b. Dangling Subscribe callout: appears midway between predictions (e.g. Match 4 of 8, Match 3 of 5) for 5 seconds
      if (subscribeCalloutInputIdx >= 0 && midwaySubscribeStart >= 0) {
        const subStart = Number(midwaySubscribeStart.toFixed(3));
        const maxSubEnd = Math.max(subStart + 1.0, params.totalDuration - params.outroDuration);
        const subEnd = Number(Math.min(subStart + 5.0, maxSubEnd).toFixed(3));
        const dropEnd = Number((subStart + 0.35).toFixed(3));
        const liftStart = Number((subEnd - 0.30).toFixed(3));

        // Gentle pendulum sway left-right while dangling
        const subX = `(W-w)/2 + sin((t-${subStart})*4.4)*14`;
        // Drops down smoothly from above (0.35s), dangles with subtle vertical bob, lifts back up in last 0.30s
        const subY = `if(lt(t,${dropEnd}), (H-h)/2 - 140*(1 - pow(1 - (t-${subStart})/0.35, 3)), if(gt(t,${liftStart}), (H-h)/2 - 140*pow((t-${liftStart})/0.30, 3), (H-h)/2 + cos((t-${subStart})*8.8)*4))`;

        filters.push(
          `${lastVideoStage}[${subscribeCalloutInputIdx}:v]overlay=x='${subX}':y='${subY}':enable='between(t,${subStart},${subEnd})'[v_subscribe_callout]`
        );
        lastVideoStage = '[v_subscribe_callout]';
      }

      // 3. Top-positioned Karaoke Subtitles with real-time active word highlight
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

  /**
   * Format seconds to ASS timestamp format H:MM:SS.cs
   */
  private formatAssTime(seconds: number): string {
    const safeSec = Math.max(0, seconds);
    const h = Math.floor(safeSec / 3600);
    const m = Math.floor((safeSec % 3600) / 60);
    const s = Math.floor(safeSec % 60);
    const cs = Math.floor((safeSec % 1) * 100);
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
  }

  /**
   * Split words into short chunks that strictly fit on ONE single line
   * (e.g. 3-4 words, max ~28 chars) so subtitles never wrap into multiple lines.
   */
  private splitIntoSingleLineChunks(words: string[], maxWords = 4, maxChars = 28): string[][] {
    if (words.length <= maxWords && words.join(' ').length <= maxChars) {
      return [words];
    }

    const chunks: string[][] = [];
    let current: string[] = [];
    let currentLen = 0;

    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      current.push(w);
      currentLen += current.length === 1 ? w.length : 1 + w.length;

      const hasPunctuation = /[.!?]$/.test(w) && i < words.length - 1;
      const isNextTooLong =
        i < words.length - 1 && currentLen + 1 + words[i + 1].length > maxChars;

      if (current.length >= maxWords || isNextTooLong || hasPunctuation) {
        chunks.push(current);
        current = [];
        currentLen = 0;
      }
    }
    if (current.length > 0) {
      chunks.push(current);
    }
    return chunks;
  }

  /**
   * Generate ASS subtitles file with dynamic active-word highlighting
   * positioned at the top of the video canvas (MarginV: 100, Alignment: 8 / \an8),
   * formatted strictly one line at a time (no multiple lines).
   */
  public generateKaraokeAssFile(
    phrases: { text: string; startTime: number; duration: number; marginV?: number }[],
    outputPath: string
  ): void {
    const dialogues: string[] = [];

    for (const phrase of phrases) {
      const cleanText = (phrase.text || '')
        .replace(/[\r\n]+/g, ' ')
        .replace(/[{}]/g, '')
        .replace(/\\/g, '')
        .trim();

      if (!cleanText) continue;

      const allWords = cleanText.split(/\s+/).filter(Boolean);
      if (allWords.length === 0) continue;

      // Weight words by character length plus pause on ending punctuation
      const weights = allWords.map((w) => {
        const letters = w.replace(/[^a-zA-Z0-9]/g, '').length;
        const base = Math.max(1, letters);
        const pause = /[.,!?]$/.test(w) ? 1.5 : 0;
        return base + pause;
      });
      const totalWeight = weights.reduce((a, b) => a + b, 0);

      const marginV = phrase.marginV !== undefined ? phrase.marginV : 100;

      // Split into single-line chunks so subtitles are displayed strictly ONE line at a time
      const chunks = this.splitIntoSingleLineChunks(allWords, 4, 28);
      let wordCursor = 0;
      let chunkStartTime = phrase.startTime;

      for (let c = 0; c < chunks.length; c++) {
        const chunkWords = chunks[c];
        const chunkWeight = chunkWords.reduce((acc, _, idx) => acc + weights[wordCursor + idx], 0);
        const chunkDuration =
          totalWeight > 0
            ? (chunkWeight / totalWeight) * phrase.duration
            : phrase.duration / chunks.length;

        let elapsedInChunk = 0;

        for (let i = 0; i < chunkWords.length; i++) {
          const wWeight = weights[wordCursor + i];
          const wordDur =
            chunkWeight > 0
              ? (wWeight / chunkWeight) * chunkDuration
              : chunkDuration / chunkWords.length;

          const wStart = chunkStartTime + elapsedInChunk;
          const wEnd =
            i === chunkWords.length - 1 ? chunkStartTime + chunkDuration : wStart + wordDur;
          elapsedInChunk += wordDur;

          // Render single-line chunk with currently spoken word in sky-blue (#38bdf8 -> ASS BGR &H00F8BD38&)
          // matching the "MATCH X OF N" pill accent, explicitly anchored at top center (\an8) with \q2 (no line wrap)
          const line = chunkWords
            .map((w, idx) => {
              if (idx === i) {
                return `{\\c&H00F8BD38&}${w}{\\c&H00FFFFFF&}`;
              }
              return w;
            })
            .join(' ');

          dialogues.push(
            `Dialogue: 0,${this.formatAssTime(wStart)},${this.formatAssTime(wEnd)},TopKaraoke,,0,0,${marginV},,{\\an8}{\\q2}${line}`
          );
        }

        // If it's the very last chunk of the phrase, hold the clean text for 0.25s after audio ends before clearing
        if (c === chunks.length - 1) {
          const holdStart = chunkStartTime + chunkDuration;
          const holdEnd = holdStart + 0.25;
          dialogues.push(
            `Dialogue: 0,${this.formatAssTime(holdStart)},${this.formatAssTime(holdEnd)},TopKaraoke,,0,0,${marginV},,{\\an8}{\\q2}${chunkWords.join(' ')}`
          );
        }

        chunkStartTime += chunkDuration;
        wordCursor += chunkWords.length;
      }
    }

    const assContent = [
      '[Script Info]',
      'ScriptType: v4.00+',
      'PlayResX: 1080',
      'PlayResY: 1920',
      'ScaledBorderAndShadow: yes',
      'WrapStyle: 2',
      '',
      '[V4+ Styles]',
      'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
      'Style: TopKaraoke,Arial,48,&H00FFFFFF&,&H00000000&,&H00000000&,&H90000000&,-1,0,0,0,100,100,1,0,1,4.5,2.5,8,60,60,100,1',
      '',
      '[Events]',
      'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
      ...dialogues
    ].join('\r\n');

    const dir = path.dirname(outputPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    fs.writeFileSync(outputPath, assContent, 'utf-8');
  }
}

export const videoComposer = new VideoComposer();
