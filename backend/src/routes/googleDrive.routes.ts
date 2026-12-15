import express, { Router, Request, Response } from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  googleDriveService,
  getDriveEnvSegment,
  sanitizeDriveFilename
} from '../services/storage/googleDriveService';

const router = Router();

function getRedirectUri(req: Request): string {
  if (process.env.GOOGLE_DRIVE_REDIRECT_URI?.trim()) {
    return process.env.GOOGLE_DRIVE_REDIRECT_URI.trim();
  }
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  let host = String(req.headers['x-forwarded-host'] || req.get('host') || '').split(',')[0].trim();
  // Google OAuth blocks raw private IPv4 redirect URIs (e.g. 192.168.x.x).
  // Rewriting to <ip>.nip.io gives a valid public DNS hostname that resolves right back to the local IP.
  const privateIpMatch = host.match(/^((?:10|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d+\.\d+)(:\d+)?$/);
  if (privateIpMatch) {
    host = `${privateIpMatch[1]}.nip.io${privateIpMatch[2] || ''}`;
  }
  return `${proto}://${host}/api/google-drive/callback`;
}

function getRefreshTokenFromReq(req: Request): string {
  const headerToken = req.headers['x-gdrive-refresh-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) return headerToken.trim();
  if (typeof req.query.token === 'string' && req.query.token.trim()) return req.query.token.trim();
  if (typeof req.body?.refreshToken === 'string' && req.body.refreshToken.trim()) {
    return req.body.refreshToken.trim();
  }
  return '';
}

function parseEnvOverride(raw: unknown): 'prod' | 'dev' | undefined {
  if (raw === 'prod' || raw === 'dev') return raw;
  return undefined;
}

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

  if (fs.existsSync(renderRoot)) {
    for (const dir of fs.readdirSync(renderRoot)) {
      if ((jobId && dir.includes(jobId)) || (groupId && dir.includes(groupId))) {
        const dirPath = path.join(renderRoot, dir);
        try {
          const files = fs.readdirSync(dirPath).filter((f) => f.endsWith('.mp4'));
          const finalFile = files.find((f) => f.startsWith('final_')) || files[0];
          if (finalFile) return path.join(dirPath, finalFile);
        } catch {
          // ignore
        }
      }
    }
  }
  return null;
}

/**
 * GET /api/google-drive/auth-url?state=<sessionId>
 */
router.get('/auth-url', (req: Request, res: Response): void => {
  try {
    const state = String(req.query.state || '').trim();
    if (!state) {
      res.status(400).json({ error: 'state parameter is required.' });
      return;
    }
    const redirectUri = getRedirectUri(req);
    const authUrl = googleDriveService.buildAuthUrl(redirectUri, state);
    const creds = googleDriveService.getOAuthCredentials();
    res.json({
      success: true,
      configured: true,
      authUrl,
      redirectUri,
      webClientId: creds?.clientId || null
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to build Google Drive auth URL' });
  }
});

/**
 * POST /api/google-drive/exchange-code
 * Exchanges a native Android/iOS Google Sign-In serverAuthCode for a Drive refresh token.
 */
router.post('/exchange-code', async (req: Request, res: Response): Promise<void> => {
  try {
    const serverAuthCode = String(req.body?.serverAuthCode || '').trim();
    if (!serverAuthCode) {
      res.status(400).json({ error: 'serverAuthCode is required.' });
      return;
    }
    const result = await googleDriveService.exchangeServerAuthCode(serverAuthCode);
    res.json({
      success: true,
      refreshToken: result.refreshToken,
      email: result.email
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to exchange Google Sign-In code' });
  }
});

/**
 * GET /api/google-drive/callback
 */
router.get('/callback', async (req: Request, res: Response): Promise<void> => {
  try {
    const code = String(req.query.code || '');
    const state = String(req.query.state || '');
    const errParam = String(req.query.error || '');

    if (errParam) {
      res.status(400).send(`<html><body style="font-family:sans-serif;background:#0b1120;color:#fff;padding:32px;"><h2>Google Drive Sign-In Cancelled</h2><p>${errParam}</p><p>You can close this window and return to GoalCast Studio.</p></body></html>`);
      return;
    }
    if (!code || !state) {
      res.status(400).send('Missing OAuth code or state.');
      return;
    }

    const redirectUri = getRedirectUri(req);
    const { email } = await googleDriveService.handleOAuthCallback(code, redirectUri, state);

    res.send(
      `<html><body style="font-family:sans-serif;background:#0b1120;color:#e2e8f0;padding:40px;text-align:center;">
        <h2 style="color:#a3e635;">Connected to Google Drive!</h2>
        <p>${email ? `Signed in as <strong>${email}</strong>.` : 'Your Google Drive is now linked.'}</p>
        <p>You can close this browser window and return to <strong>GoalCast Studio</strong>.</p>
      </body></html>`
    );
  } catch (err: any) {
    res.status(500).send(
      `<html><body style="font-family:sans-serif;background:#0b1120;color:#fca5a5;padding:32px;">
        <h2>Google Drive Connection Failed</h2>
        <p>${err?.message || 'Unknown error'}</p>
      </body></html>`
    );
  }
});

/**
 * GET /api/google-drive/poll?state=<sessionId>
 */
router.get('/poll', (req: Request, res: Response): void => {
  const state = String(req.query.state || '').trim();
  if (!state) {
    res.status(400).json({ error: 'state is required.' });
    return;
  }
  const result = googleDriveService.consumePendingAuth(state);
  if (!result) {
    res.json({ success: true, ready: false });
    return;
  }
  res.json({
    success: true,
    ready: true,
    refreshToken: result.refreshToken,
    email: result.email
  });
});

/**
 * POST /api/google-drive/status
 */
router.post('/status', async (req: Request, res: Response): Promise<void> => {
  try {
    const refreshToken = getRefreshTokenFromReq(req);
    const envOverride = parseEnvOverride(req.body?.env);
    const oauthConfigured = Boolean(googleDriveService.getOAuthCredentials());

    if (!oauthConfigured) {
      res.json({
        success: true,
        configured: false,
        connected: false,
        folderPath: `GoalCast Studio/${envOverride || getDriveEnvSegment()}`,
        error: 'Google OAuth credentials are not configured in backend/.env'
      });
      return;
    }

    if (!refreshToken) {
      res.json({
        success: true,
        configured: true,
        connected: false,
        folderPath: `GoalCast Studio/${envOverride || getDriveEnvSegment()}`
      });
      return;
    }

    const accessToken = await googleDriveService.getAccessToken(refreshToken);
    const { folderPath } = await googleDriveService.ensureEnvFolder(accessToken, envOverride);
    res.json({
      success: true,
      configured: true,
      connected: true,
      folderPath
    });
  } catch (err: any) {
    res.json({
      success: true,
      configured: true,
      connected: false,
      folderPath: `GoalCast Studio/${getDriveEnvSegment()}`,
      error: err?.message || 'Google Drive token invalid or expired'
    });
  }
});

/**
 * POST /api/google-drive/upload-job
 */
router.post('/upload-job', async (req: Request, res: Response): Promise<void> => {
  try {
    const refreshToken = getRefreshTokenFromReq(req);
    if (!refreshToken) {
      res.status(401).json({ error: 'Missing Google Drive refresh token.' });
      return;
    }
    const { jobId, groupId, filename, env } = req.body || {};
    const localPath = resolveRenderedVideoPath(jobId, groupId);
    if (!localPath) {
      res.status(404).json({ error: 'Rendered video file not found on server.' });
      return;
    }

    const targetFilename = sanitizeDriveFilename(
      filename || (groupId ? `goalcast_${groupId}.mp4` : `goalcast_${jobId}.mp4`)
    );
    const uploaded = await googleDriveService.uploadLocalFile(
      refreshToken,
      localPath,
      targetFilename,
      'video/mp4',
      parseEnvOverride(env)
    );

    console.log(
      `[GoogleDrive] ☁️ Uploaded ${uploaded.filename} to user Drive "${uploaded.folderPath}" (${(
        uploaded.sizeBytes /
        (1024 * 1024)
      ).toFixed(2)} MB)`
    );
    res.json({ success: true, ...uploaded });
  } catch (err: any) {
    console.error('[GoogleDrive] upload-job error:', err?.message || err);
    res.status(500).json({ error: err?.message || 'Failed to upload video to Google Drive' });
  }
});

/**
 * POST /api/google-drive/upload-raw?filename=goalcast_xxx.mp4&env=dev
 */
router.post(
  '/upload-raw',
  express.raw({ type: '*/*', limit: '250mb' }),
  async (req: Request, res: Response): Promise<void> => {
    try {
      const refreshToken = getRefreshTokenFromReq(req);
      if (!refreshToken) {
        res.status(401).json({ error: 'Missing Google Drive refresh token.' });
        return;
      }

      const rawFilename = String(req.query.filename || '');
      if (!rawFilename) {
        res.status(400).json({ error: 'filename query parameter is required.' });
        return;
      }

      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from([]);
      if (buffer.length === 0) {
        res.status(400).json({ error: 'Empty file payload.' });
        return;
      }

      const contentType = String(req.headers['content-type'] || 'video/mp4');
      const uploaded = await googleDriveService.uploadBuffer(
        refreshToken,
        rawFilename,
        buffer,
        contentType,
        parseEnvOverride(req.query.env)
      );

      console.log(
        `[GoogleDrive] ☁️ Migrated device file ${uploaded.filename} to user Drive "${uploaded.folderPath}"`
      );
      res.json({ success: true, ...uploaded });
    } catch (err: any) {
      console.error('[GoogleDrive] upload-raw error:', err?.message || err);
      res.status(500).json({ error: err?.message || 'Failed to migrate file to Google Drive' });
    }
  }
);

/**
 * GET /api/google-drive/stream/:filename?token=<refreshToken>&env=dev
 */
router.get('/stream/:filename', async (req: Request, res: Response): Promise<void> => {
  try {
    const refreshToken = getRefreshTokenFromReq(req);
    if (!refreshToken) {
      res.status(401).json({ error: 'Missing Google Drive token.' });
      return;
    }
    const filename = String(req.params.filename || '');
    await googleDriveService.streamFile(
      refreshToken,
      filename,
      req,
      res,
      parseEnvOverride(req.query.env)
    );
  } catch (err: any) {
    if (!res.headersSent) {
      res.status(500).json({ error: err?.message || 'Failed to stream Google Drive file' });
    }
  }
});

/**
 * DELETE /api/google-drive/group/:groupId?env=dev
 */
router.delete('/group/:groupId', async (req: Request, res: Response): Promise<void> => {
  try {
    const refreshToken = getRefreshTokenFromReq(req);
    if (!refreshToken) {
      res.status(401).json({ error: 'Missing Google Drive refresh token.' });
      return;
    }
    const groupId = String(req.params.groupId || '');
    const deletedCount = await googleDriveService.deleteGroupFiles(
      refreshToken,
      groupId,
      parseEnvOverride(req.query.env)
    );
    res.json({ success: true, deletedCount });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to delete Google Drive files' });
  }
});

export default router;
