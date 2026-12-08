import { Router, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { videoComposer } from '../services/video/videoComposer';
import { videoJobManager } from '../services/video/jobManager';
import { videoPipelineRegistry } from '../services/video/pipelines/videoPipelineRegistry';
import { VideoValidationError } from '../services/video/pipelines/videoTypes';
import { prisma } from '../db/prisma';
import { getPreviousHitGameGroup } from '../services/predictions/previousHitService';
import { evaluateGameStatusFromScore } from '../services/predictions/scoreEvaluator';
import {
  DEFAULT_BACKGROUND_VIDEO,
  DEFAULT_BACKGROUND_AUDIO,
  DEFAULT_VOICE_ACTOR,
  DEFAULT_THUMBNAIL_TIMESTAMP
} from '../constants/videoDefaults';

const router = Router();

/**
 * Resolves video path from in-memory manager or disk search
 */
function resolveVideoPath(identifier: string): string | null {
  // 1. Check in-memory job manager
  const job = videoJobManager.getJob(identifier);
  if (job?.videoPath && fs.existsSync(job.videoPath)) {
    return job.videoPath;
  }

  // 2. Check filesystem temp directory
  const renderBase = path.join(os.tmpdir(), 'goalcast_render');
  if (fs.existsSync(renderBase)) {
    // 2a. Direct folder match: goalcast_render/<identifier>/
    const directFolder = path.join(renderBase, identifier);
    if (fs.existsSync(directFolder) && fs.statSync(directFolder).isDirectory()) {
      const files = fs.readdirSync(directFolder);
      const mp4 = files.find((f) => f.endsWith('.mp4'));
      if (mp4) return path.join(directFolder, mp4);
    }

    // 2b. Scan subfolders containing identifier
    const entries = fs.readdirSync(renderBase);
    for (const entry of entries) {
      if (entry.includes(identifier)) {
        const fullDir = path.join(renderBase, entry);
        if (fs.statSync(fullDir).isDirectory()) {
          const files = fs.readdirSync(fullDir);
          const mp4 = files.find((f) => f.endsWith('.mp4'));
          if (mp4) return path.join(fullDir, mp4);
        }
      }
    }

    // 2c. Fallback for UUID groupIds or 'latest' (in production/runtime only): find newest rendered MP4 on disk
    const isUuidOrLatest = identifier === 'latest' || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(identifier);
    if (isUuidOrLatest && process.env.NODE_ENV !== 'test') {
      const dirsWithMtime = entries
        .map((entry) => {
          const fullDir = path.join(renderBase, entry);
          try {
            const stat = fs.statSync(fullDir);
            return stat.isDirectory() ? { dir: fullDir, mtime: stat.mtimeMs } : null;
          } catch {
            return null;
          }
        })
        .filter((x): x is { dir: string; mtime: number } => x !== null)
        .sort((a, b) => b.mtime - a.mtime);

      for (const d of dirsWithMtime) {
        try {
          const files = fs.readdirSync(d.dir);
          const mp4 = files.find((f) => f.endsWith('.mp4'));
          if (mp4) return path.join(d.dir, mp4);
        } catch {}
      }
    }
  }

  return null;
}

/**
 * Resolves thumbnail path from in-memory manager or disk search
 */
function resolveThumbnailPath(identifier: string): string | null {
  const job = videoJobManager.getJob(identifier);
  if (job?.thumbnailPath && fs.existsSync(job.thumbnailPath)) {
    return job.thumbnailPath;
  }

  const renderBase = path.join(os.tmpdir(), 'goalcast_render');
  if (fs.existsSync(renderBase)) {
    const directFolder = path.join(renderBase, identifier);
    if (fs.existsSync(directFolder) && fs.statSync(directFolder).isDirectory()) {
      const thumb = path.join(directFolder, 'thumbnail.jpg');
      if (fs.existsSync(thumb)) return thumb;
    }
  }

  return null;
}

/**
 * GET /api/video/progress/:jobId
 * Returns current status of video generation job
 */
router.get('/progress/:jobId', (req: Request, res: Response): void => {
  const jobId = req.params.jobId as string;
  const job = videoJobManager.getJob(jobId);

  if (!job) {
    res.status(404).json({ error: 'Video generation job not found' });
    return;
  }

  res.json(job);
});

/**
 * GET /api/video/download/:jobId
 * Streams video file with full HTTP Range (206) support for mobile video players
 */
router.get('/download/:jobId', (req: Request, res: Response): void => {
  const jobId = req.params.jobId as string;
  const videoPath = resolveVideoPath(jobId);

  if (!videoPath || !fs.existsSync(videoPath)) {
    res.status(404).json({ error: 'Video is not ready or does not exist.' });
    return;
  }

  const stat = fs.statSync(videoPath);
  const fileSize = stat.size;
  const range = req.headers.range;

  if (range) {
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;

    if (start >= fileSize) {
      res.status(416).send('Requested range not satisfiable');
      return;
    }

    const chunksize = end - start + 1;
    const file = fs.createReadStream(videoPath, { start, end });
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunksize,
      'Content-Type': 'video/mp4'
    });
    file.pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Length': fileSize,
      'Content-Type': 'video/mp4',
      'Accept-Ranges': 'bytes'
    });
    fs.createReadStream(videoPath).pipe(res);
  }
});

/**
 * GET /api/video/thumbnail/:jobId
 * Returns extracted thumbnail image
 */
router.get('/thumbnail/:jobId', (req: Request, res: Response): void => {
  const jobId = req.params.jobId as string;
  const thumbPath = resolveThumbnailPath(jobId);

  if (!thumbPath || !fs.existsSync(thumbPath)) {
    res.status(404).json({ error: 'Thumbnail not found.' });
    return;
  }

  res.sendFile(thumbPath);
});

/**
 * POST or GET /api/video/test
 * Test route for video generation with fallback defaults for all parameters
 */
const handleTestRoute = async (req: Request, res: Response): Promise<void> => {
  try {
    const params = req.method === 'POST' ? req.body : req.query;
    const jobId = `test_${Date.now()}`;

    // Defaults for testing
    const targetDate = params.targetDate || new Date(Date.now() + 86400000).toISOString().split('T')[0];
    const backgroundVideo = params.backgroundVideo || DEFAULT_BACKGROUND_VIDEO;
    const backgroundAudio = params.backgroundAudio || DEFAULT_BACKGROUND_AUDIO;
    const voiceActor = params.voiceActor || DEFAULT_VOICE_ACTOR;
    const customIntroSpeech =
      typeof params.customIntroSpeech === 'string' ? params.customIntroSpeech.trim() : undefined;
    const thumbnailTimestamp = parseFloat(params.thumbnailTimestamp) || DEFAULT_THUMBNAIL_TIMESTAMP;

    const defaultGames = [
      {
        homeTeam: 'Real Madrid',
        awayTeam: 'Barcelona',
        homeTeamLogo: 'https://upload.wikimedia.org/wikipedia/en/5/56/Real_Madrid_CF.svg',
        awayTeamLogo: 'https://upload.wikimedia.org/wikipedia/en/4/47/FC_Barcelona_%28crest%29.svg',
        competition: 'La Liga',
        kickoffTime: `${targetDate}T20:00:00Z`,
        selections: [
          {
            code: 'BTTS_YES',
            label: 'Both Teams to Score - Yes',
            spokenText: 'Both teams to score'
          }
        ]
      },
      {
        homeTeam: 'Arsenal',
        awayTeam: 'Chelsea',
        homeTeamLogo: 'https://upload.wikimedia.org/wikipedia/en/5/53/Arsenal_FC.svg',
        awayTeamLogo: 'https://upload.wikimedia.org/wikipedia/en/c/cc/Chelsea_FC.svg',
        competition: 'Premier League',
        kickoffTime: `${targetDate}T17:30:00Z`,
        selections: [
          {
            code: '1X',
            label: 'Home or Draw (1X)',
            spokenText: 'Arsenal to win or draw'
          }
        ]
      }
    ];

    const games = Array.isArray(params.games) && params.games.length > 0 ? params.games : defaultGames;

    videoJobManager.createJob(jobId);

    // Run asynchronously or await
    const previousWonGroup = params.previousWonGroup || (await getPreviousHitGameGroup()) || undefined;

    const result = await videoComposer.renderVideo({
      jobId,
      targetDate,
      games,
      backgroundVideo,
      backgroundAudio,
      voiceActor,
      customIntroSpeech,
      thumbnailTimestamp,
      previousWonGroup,
      onProgress: (percent, step) => {
        videoJobManager.updateProgress(jobId, percent, step);
      }
    });

    videoJobManager.completeJob(jobId, result);

    res.json({
      success: true,
      jobId,
      message: 'Test video generation complete',
      durationSeconds: result.durationSeconds,
      downloadUrl: `/api/video/download/${jobId}`,
      ...(result.thumbnailPath ? { thumbnailUrl: `/api/video/thumbnail/${jobId}` } : {})
    });
  } catch (error: any) {
    console.error('[VideoTestRoute] Error generating video:', error);
    res.status(500).json({
      error: 'Failed to generate test video',
      details: error?.message || 'Internal render error'
    });
  }
};

router.post('/test', handleTestRoute);
router.get('/test', handleTestRoute);

/**
 * GET /api/video/types
 * Lists all registered video generation pipeline types
 */
router.get('/types', (_req: Request, res: Response): void => {
  res.json({
    success: true,
    types: videoPipelineRegistry.listTypes()
  });
});

/**
 * POST /api/video/recap
 * Generates a full recap video for a prediction group.
 * Strictly requires EVERY game in the group to have both homeScore and awayScore set.
 */
router.post('/recap', async (req: Request, res: Response): Promise<void> => {
  try {
    const {
      groupId,
      backgroundVideo = DEFAULT_BACKGROUND_VIDEO,
      backgroundAudio = DEFAULT_BACKGROUND_AUDIO,
      voiceActor = DEFAULT_VOICE_ACTOR,
      customIntroSpeech = '',
      thumbnailTimestamp = DEFAULT_THUMBNAIL_TIMESTAMP
    } = req.body || {};

    if (!groupId || typeof groupId !== 'string') {
      res.status(400).json({ error: 'groupId is required to generate a recap video.' });
      return;
    }

    const group = await prisma.predictionGroup.findUnique({
      where: { id: groupId },
      include: {
        games: {
          orderBy: { orderIndex: 'asc' },
          include: { selections: true }
        }
      }
    });

    if (!group) {
      res.status(404).json({ error: 'Prediction group not found.' });
      return;
    }

    const jobId = `recap_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const targetDate = group.targetDate.toISOString().split('T')[0];

    const recapGames = (group.games || []).map((g) => ({
      homeTeam: g.homeTeam,
      homeTeamLogo: g.homeTeamLogo || undefined,
      awayTeam: g.awayTeam,
      awayTeamLogo: g.awayTeamLogo || undefined,
      competition: g.competition,
      competitionLogo: g.competitionLogo || undefined,
      kickoffTime: g.kickoffTime.toISOString(),
      homeScore: g.homeScore,
      awayScore: g.awayScore,
      selections: (g.selections || []).map((s) => ({
        code: s.code,
        label: s.label,
        spokenText: s.spokenText
      })),
      evaluatedStatus: evaluateGameStatusFromScore({
        homeScore: g.homeScore,
        awayScore: g.awayScore,
        selections: g.selections || []
      })
    }));

    const renderRequest = {
      type: 'RECAP' as const,
      jobId,
      groupId: group.id,
      targetDate,
      games: recapGames,
      backgroundVideo,
      backgroundAudio,
      voiceActor,
      customIntroSpeech: typeof customIntroSpeech === 'string' ? customIntroSpeech.trim() : undefined,
      thumbnailTimestamp: parseFloat(thumbnailTimestamp) || DEFAULT_THUMBNAIL_TIMESTAMP,
      onProgress: (pct: number, msg: string) => {
        videoJobManager.updateProgress(jobId, pct, msg);
      }
    };

    // Synchronously validate preconditions (every game must have a score!) before queuing job
    videoPipelineRegistry.validate(renderRequest);

    videoJobManager.createJob(jobId);

    // Launch recap video rendering in background
    (async () => {
      try {
        const result = await videoPipelineRegistry.render(renderRequest);
        videoJobManager.completeJob(jobId, result);
      } catch (err: any) {
        console.error('[VideoRecapRoute] Recap video render failed:', err);
        videoJobManager.failJob(jobId, err?.message || 'Recap video rendering error');
      }
    })();

    res.json({
      success: true,
      jobId,
      groupId: group.id,
      videoType: 'RECAP',
      status: 'PREVIEW',
      progressUrl: `/api/video/progress/${jobId}`,
      downloadUrl: `/api/video/download/${jobId}`
    });
  } catch (error: any) {
    if (error instanceof VideoValidationError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('[VideoRecapRoute] Error initiating recap video:', error);
    res.status(500).json({
      error: 'Failed to start recap video generation',
      details: error?.message || 'Internal error'
    });
  }
});

/**
 * POST /api/video/correct-score
 * Initiates Correct Score prediction video generation via VideoPipelineRegistry,
 * saves PredictionGroup in PREVIEW status so it integrates with History & Social Publishing.
 */
router.post('/correct-score', async (req: Request, res: Response): Promise<void> => {
  try {
    const {
      targetDate,
      games,
      backgroundVideo = DEFAULT_BACKGROUND_VIDEO,
      backgroundAudio = DEFAULT_BACKGROUND_AUDIO,
      voiceActor = DEFAULT_VOICE_ACTOR,
      customIntroSpeech = '',
      thumbnailTimestamp = DEFAULT_THUMBNAIL_TIMESTAMP,
      description = '',
      scheduledPostTime
    } = req.body || {};

    if (!Array.isArray(games) || games.length === 0) {
      res.status(400).json({ error: 'Please select at least one game with a predicted score.' });
      return;
    }

    const jobId = `cs_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const safeTargetDate =
      typeof targetDate === 'string' && targetDate.trim()
        ? targetDate.trim()
        : new Date(Date.now() + 86400000).toISOString().split('T')[0];

    const mappedGames = games.map((g: any, index: number) => {
      const h = Number(g.predictedHomeScore);
      const a = Number(g.predictedAwayScore);
      return {
        homeTeam: g.homeTeam,
        homeTeamLogo: g.homeTeamLogo || undefined,
        awayTeam: g.awayTeam,
        awayTeamLogo: g.awayTeamLogo || undefined,
        competition: g.competition || 'Football',
        competitionLogo: g.competitionLogo || undefined,
        kickoffTime: g.kickoffTime || new Date().toISOString(),
        orderIndex: index,
        predictedHomeScore: h,
        predictedAwayScore: a,
        reason: typeof g.reason === 'string' && g.reason.trim() ? g.reason.trim() : undefined
      };
    });

    const renderRequest = {
      type: 'CORRECT_SCORE' as const,
      jobId,
      targetDate: safeTargetDate,
      games: mappedGames,
      backgroundVideo,
      backgroundAudio,
      voiceActor,
      customIntroSpeech:
        typeof customIntroSpeech === 'string' ? customIntroSpeech.trim() : undefined,
      thumbnailTimestamp: parseFloat(thumbnailTimestamp) || DEFAULT_THUMBNAIL_TIMESTAMP,
      onProgress: (pct: number, msg: string) => {
        videoJobManager.updateProgress(jobId, pct, msg);
      }
    };

    // Validate before creating DB record or queuing render
    videoPipelineRegistry.validate(renderRequest);

    let savedGroupId = jobId;
    try {
      const created = await prisma.predictionGroup.create({
        data: {
          status: 'PREVIEW',
          targetDate: new Date(safeTargetDate),
          description: description || `Exact score predictions for ${safeTargetDate}`,
          backgroundVideo,
          backgroundAudio,
          voiceActor,
          thumbnailTimestamp: parseFloat(thumbnailTimestamp) || DEFAULT_THUMBNAIL_TIMESTAMP,
          scheduledPostTime: scheduledPostTime ? new Date(scheduledPostTime) : null,
          games: {
            create: mappedGames.map((g: any) => ({
              homeTeam: g.homeTeam,
              homeTeamLogo: g.homeTeamLogo || null,
              awayTeam: g.awayTeam,
              awayTeamLogo: g.awayTeamLogo || null,
              competition: g.competition,
              competitionLogo: g.competitionLogo || null,
              kickoffTime: new Date(g.kickoffTime),
              orderIndex: g.orderIndex,
              reason: g.reason || null,
              selections: {
                create: [
                  {
                    category: 'RESULT',
                    code: `CS_${g.predictedHomeScore}_${g.predictedAwayScore}`,
                    label: `Exact Score ${g.predictedHomeScore} - ${g.predictedAwayScore}`,
                    spokenText: `${g.predictedHomeScore} to ${g.predictedAwayScore}`
                  }
                ]
              }
            }))
          }
        }
      });
      savedGroupId = created.id;
    } catch (dbErr) {
      console.warn('[VideoCorrectScoreRoute] DB save skipped:', dbErr);
    }

    videoJobManager.createJob(jobId);

    // Launch correct score video rendering in background
    (async () => {
      try {
        const result = await videoPipelineRegistry.render(renderRequest);
        videoJobManager.completeJob(jobId, result);
      } catch (err: any) {
        console.error('[VideoCorrectScoreRoute] Correct score render failed:', err);
        videoJobManager.failJob(jobId, err?.message || 'Correct score rendering error');
      }
    })();

    res.json({
      success: true,
      jobId,
      groupId: savedGroupId,
      videoType: 'CORRECT_SCORE',
      status: 'PREVIEW',
      progressUrl: `/api/video/progress/${jobId}`,
      downloadUrl: `/api/video/download/${jobId}`
    });
  } catch (error: any) {
    if (error instanceof VideoValidationError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('[VideoCorrectScoreRoute] Error initiating correct score video:', error);
    res.status(500).json({
      error: 'Failed to start correct score video generation',
      details: error?.message || 'Internal error'
    });
  }
});

/**
 * POST /api/video/simulate
 * Generates a Neon Football Physics Simulator video for a single match.
 * Intentionally NOT saved to History / DB.
 * Pass `sync: true` to await completion and receive the ready downloadUrl immediately.
 */
router.post('/simulate', async (req: Request, res: Response): Promise<void> => {
  try {
    const {
      homeTeam,
      awayTeam,
      homeTeamLogo,
      awayTeamLogo,
      homeTeamColor,
      awayTeamColor,
      competition = 'Football',
      competitionLogo,
      targetDate,
      kickoffTime,
      durationSeconds,
      thumbnailTimestamp,
      seed,
      sync = false
    } = req.body || {};

    const jobId = `sim_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const parsedDuration =
      durationSeconds !== undefined ? Number(durationSeconds) : 60;
    const safeDuration = Number.isFinite(parsedDuration)
      ? Math.max(15, Math.min(90, Math.round(parsedDuration)))
      : 60;

    const resolvedDate =
      typeof targetDate === 'string' && targetDate.trim()
        ? targetDate.trim()
        : typeof kickoffTime === 'string' && kickoffTime.trim()
          ? kickoffTime.trim().slice(0, 10)
          : new Date().toISOString().split('T')[0];

    const renderRequest = {
      type: 'SIMULATION' as const,
      jobId,
      targetDate: resolvedDate,
      homeTeam: typeof homeTeam === 'string' ? homeTeam.trim() : '',
      awayTeam: typeof awayTeam === 'string' ? awayTeam.trim() : '',
      homeTeamLogo: typeof homeTeamLogo === 'string' ? homeTeamLogo : undefined,
      awayTeamLogo: typeof awayTeamLogo === 'string' ? awayTeamLogo : undefined,
      homeTeamColor: typeof homeTeamColor === 'string' ? homeTeamColor : undefined,
      awayTeamColor: typeof awayTeamColor === 'string' ? awayTeamColor : undefined,
      competition: typeof competition === 'string' && competition.trim() ? competition.trim() : 'Football',
      competitionLogo: typeof competitionLogo === 'string' ? competitionLogo : undefined,
      durationSeconds: safeDuration,
      thumbnailTimestamp:
        thumbnailTimestamp !== undefined ? parseFloat(thumbnailTimestamp) : undefined,
      seed: seed !== undefined && Number.isFinite(Number(seed)) ? Number(seed) : undefined,
      onProgress: (pct: number, msg: string) => {
        videoJobManager.updateProgress(jobId, pct, msg);
      }
    };

    videoPipelineRegistry.validate(renderRequest);
    videoJobManager.createJob(jobId);

    if (sync === true || sync === 'true') {
      const result = await videoPipelineRegistry.render(renderRequest);
      videoJobManager.completeJob(jobId, result);
      res.json({
        success: true,
        jobId,
        videoType: 'SIMULATION',
        status: 'COMPLETED',
        durationSeconds: result.durationSeconds,
        downloadUrl: `/api/video/download/${jobId}`,
        ...(result.thumbnailPath ? { thumbnailUrl: `/api/video/thumbnail/${jobId}` } : {})
      });
      return;
    }

    (async () => {
      try {
        const result = await videoPipelineRegistry.render(renderRequest);
        videoJobManager.completeJob(jobId, result);
      } catch (err: any) {
        console.error('[VideoSimulateRoute] Simulation render failed:', err);
        videoJobManager.failJob(jobId, err?.message || 'Simulation rendering error');
      }
    })();

    res.json({
      success: true,
      jobId,
      videoType: 'SIMULATION',
      status: 'PREVIEW',
      progressUrl: `/api/video/progress/${jobId}`,
      downloadUrl: `/api/video/download/${jobId}`
    });
  } catch (error: any) {
    if (error instanceof VideoValidationError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('[VideoSimulateRoute] Error initiating simulation video:', error);
    res.status(500).json({
      error: 'Failed to generate match simulation video',
      details: error?.message || 'Internal error'
    });
  }
});

export default router;
