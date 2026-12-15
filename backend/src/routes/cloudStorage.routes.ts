import express, { Router, Request, Response } from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  cloudStorageService,
  normalizeFolderPrefix,
  sanitizeCloudFilename
} from '../services/storage/cloudStorageService';

const router = Router();

function resolveRenderedVideoPath(jobId?: string, groupId?: string): string | null {
  const renderRoot = path.join(os.tmpdir(), 'goalcast_render');
  const candidates: string[] = [];

  if (jobId) {
    candidates.push(path.join(renderRoot, jobId, `final_goalcast_${jobId}.mp4`));
    candidates.push(path.join(renderRoot, jobId, `final_${jobId}.mp4`));
  }
  if (groupId) {
    candidates.push(path.join(renderRoot, groupId, `final_goalcast_${groupId}.mp4`));
  }

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }

  // Fallback scan inside goalcast_render for matching jobId or groupId
  if (fs.existsSync(renderRoot)) {
    const dirs = fs.readdirSync(renderRoot);
    for (const dir of dirs) {
      if ((jobId && dir.includes(jobId)) || (groupId && dir.includes(groupId))) {
        const dirPath = path.join(renderRoot, dir);
        try {
          const files = fs.readdirSync(dirPath).filter((f) => f.endsWith('.mp4'));
          const finalFile = files.find((f) => f.startsWith('final_')) || files[0];
          if (finalFile) return path.join(dirPath, finalFile);
        } catch {
          // ignore non-dir entries
        }
      }
    }
  }
  return null;
}

/**
 * GET /api/cloud-storage/status?folderPrefix=goalcast-studio/
 */
router.get('/status', async (req: Request, res: Response): Promise<void> => {
  try {
    const folderPrefix = typeof req.query.folderPrefix === 'string' ? req.query.folderPrefix : undefined;
    const status = await cloudStorageService.getStatus(folderPrefix);
    res.json({ success: true, ...status });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to check cloud storage status' });
  }
});

/**
 * GET /api/cloud-storage/files?folderPrefix=goalcast-studio/
 */
router.get('/files', async (req: Request, res: Response): Promise<void> => {
  try {
    const folderPrefix = typeof req.query.folderPrefix === 'string' ? req.query.folderPrefix : undefined;
    const files = await cloudStorageService.listFiles(folderPrefix);
    res.json({
      success: true,
      folderPrefix: normalizeFolderPrefix(folderPrefix),
      files
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to list cloud files' });
  }
});

/**
 * POST /api/cloud-storage/upload-job
 * Uploads a backend-rendered video directly to Google Cloud Storage (zero mobile device storage).
 */
router.post('/upload-job', async (req: Request, res: Response): Promise<void> => {
  try {
    const { jobId, groupId, filename, folderPrefix } = req.body || {};
    if (!jobId && !groupId) {
      res.status(400).json({ error: 'jobId or groupId is required.' });
      return;
    }

    const localPath = resolveRenderedVideoPath(jobId, groupId);
    if (!localPath) {
      res.status(404).json({ error: 'Rendered video file not found on server.' });
      return;
    }

    const targetFilename = sanitizeCloudFilename(
      filename || (groupId ? `goalcast_${groupId}.mp4` : `goalcast_${jobId}.mp4`)
    );

    const uploaded = await cloudStorageService.uploadLocalFile(
      localPath,
      targetFilename,
      'video/mp4',
      folderPrefix
    );

    console.log(
      `[CloudStorage] ☁️ Uploaded job video to gs://${uploaded.bucketName}/${uploaded.objectPath} (${(
        uploaded.sizeBytes /
        (1024 * 1024)
      ).toFixed(2)} MB)`
    );

    res.json({
      success: true,
      filename: targetFilename,
      ...uploaded
    });
  } catch (err: any) {
    console.error('[CloudStorage] Upload job error:', err?.message || err);
    res.status(500).json({ error: err?.message || 'Failed to upload video to Google Cloud Storage' });
  }
});

/**
 * POST /api/cloud-storage/upload-raw?filename=goalcast_xxx.mp4&folderPrefix=goalcast-studio/
 * Accepts raw video bytes from mobile device during migration to Google Cloud Storage.
 */
router.post(
  '/upload-raw',
  express.raw({ type: '*/*', limit: '250mb' }),
  async (req: Request, res: Response): Promise<void> => {
    try {
      const rawFilename = String(req.query.filename || '');
      const folderPrefix = typeof req.query.folderPrefix === 'string' ? req.query.folderPrefix : undefined;
      if (!rawFilename) {
        res.status(400).json({ error: 'filename query parameter is required.' });
        return;
      }

      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from([]);
      if (buffer.length === 0) {
        res.status(400).json({ error: 'Empty file payload.' });
        return;
      }

      const safeFilename = sanitizeCloudFilename(rawFilename);
      const contentType = String(req.headers['content-type'] || 'video/mp4');
      const uploaded = await cloudStorageService.uploadBuffer(
        safeFilename,
        buffer,
        contentType,
        folderPrefix
      );

      console.log(
        `[CloudStorage] ☁️ Migrated device file to gs://${uploaded.bucketName}/${uploaded.objectPath} (${(
          uploaded.sizeBytes /
          (1024 * 1024)
        ).toFixed(2)} MB)`
      );

      res.json({
        success: true,
        filename: safeFilename,
        ...uploaded
      });
    } catch (err: any) {
      console.error('[CloudStorage] Raw upload error:', err?.message || err);
      res.status(500).json({ error: err?.message || 'Failed to migrate file to Google Cloud Storage' });
    }
  }
);

/**
 * GET /api/cloud-storage/stream/:filename?folderPrefix=goalcast-studio/
 * Streams a cloud-stored video directly from GCS with HTTP 206 Range support.
 */
router.get('/stream/:filename', async (req: Request, res: Response): Promise<void> => {
  try {
    const filename = String(req.params.filename || '');
    const folderPrefix = typeof req.query.folderPrefix === 'string' ? req.query.folderPrefix : undefined;
    await cloudStorageService.streamFile(filename, req, res, folderPrefix);
  } catch (err: any) {
    if (!res.headersSent) {
      res.status(500).json({ error: err?.message || 'Failed to stream cloud video' });
    }
  }
});

/**
 * DELETE /api/cloud-storage/group/:groupId?folderPrefix=goalcast-studio/
 */
router.delete('/group/:groupId', async (req: Request, res: Response): Promise<void> => {
  try {
    const groupId = String(req.params.groupId || '');
    const folderPrefix = typeof req.query.folderPrefix === 'string' ? req.query.folderPrefix : undefined;
    if (!groupId) {
      res.status(400).json({ error: 'groupId is required.' });
      return;
    }

    const deletedCount = await cloudStorageService.deleteGroupFiles(groupId, folderPrefix);
    res.json({ success: true, deletedCount });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to delete cloud files' });
  }
});

export default router;
