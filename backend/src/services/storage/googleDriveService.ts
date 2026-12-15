import { Request, Response } from 'express';
import fs from 'fs';

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email';
const ROOT_FOLDER_NAME = 'GoalCast Studio';

export function getDriveEnvSegment(): 'prod' | 'dev' {
  const explicit = (process.env.GOOGLE_DRIVE_ENV || process.env.GCS_ENV || '').trim().toLowerCase();
  if (explicit === 'prod' || explicit === 'production') return 'prod';
  if (explicit === 'dev' || explicit === 'development') return 'dev';
  return process.env.NODE_ENV === 'production' ? 'prod' : 'dev';
}

export function sanitizeDriveFilename(raw: string): string {
  const base = raw.replace(/\\/g, '/').split('/').pop() || '';
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new Error('Invalid filename');
  }
  return cleaned;
}

interface PendingAuthResult {
  refreshToken: string;
  email: string | null;
  expiresAt: number;
}

class GoogleDriveService {
  private pendingAuth = new Map<string, PendingAuthResult>();
  private accessTokenCache = new Map<string, { token: string; expiresAt: number }>();

  public getOAuthCredentials(): { clientId: string; clientSecret: string } | null {
    const clientId = (process.env.GOOGLE_DRIVE_CLIENT_ID || process.env.YOUTUBE_CLIENT_ID || '').trim();
    const clientSecret = (
      process.env.GOOGLE_DRIVE_CLIENT_SECRET ||
      process.env.YOUTUBE_CLIENT_SECRET ||
      ''
    ).trim();
    if (!clientId || !clientSecret) return null;
    return { clientId, clientSecret };
  }

  public buildAuthUrl(redirectUri: string, state: string): string {
    const creds = this.getOAuthCredentials();
    if (!creds) {
      throw new Error(
        'Google OAuth is not configured. Set GOOGLE_DRIVE_CLIENT_ID & GOOGLE_DRIVE_CLIENT_SECRET (or YOUTUBE_CLIENT_ID & YOUTUBE_CLIENT_SECRET) in backend/.env.'
      );
    }

    const params = new URLSearchParams({
      client_id: creds.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: DRIVE_SCOPE,
      access_type: 'offline',
      prompt: 'consent',
      state
    });

    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  }

  public async handleOAuthCallback(
    code: string,
    redirectUri: string,
    state: string
  ): Promise<{ email: string | null }> {
    const creds = this.getOAuthCredentials();
    if (!creds) {
      throw new Error('Google OAuth credentials are not configured on the backend.');
    }

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code'
      }).toString()
    });

    const tokenData: any = await tokenRes.json();
    if (!tokenRes.ok || !tokenData.access_token) {
      throw new Error(tokenData.error_description || tokenData.error || 'Failed to exchange Google OAuth code');
    }

    const refreshToken = String(tokenData.refresh_token || '');
    if (!refreshToken) {
      throw new Error('Google did not return a refresh token. Please revoke access and try again.');
    }

    let email: string | null = null;
    try {
      const userRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` }
      });
      if (userRes.ok) {
        const userInfo: any = await userRes.json();
        email = userInfo.email || null;
      }
    } catch {
      // optional email lookup
    }

    this.pendingAuth.set(state, {
      refreshToken,
      email,
      expiresAt: Date.now() + 5 * 60 * 1000
    });

    return { email };
  }

  /**
   * Exchanges a native Android/iOS Google Sign-In serverAuthCode (no redirect_uri)
   * for a long-lived refresh token + user email.
   */
  public async exchangeServerAuthCode(
    serverAuthCode: string
  ): Promise<{ refreshToken: string; email: string | null }> {
    const creds = this.getOAuthCredentials();
    if (!creds) {
      throw new Error('Google OAuth credentials are not configured on the backend.');
    }

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: serverAuthCode,
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
        redirect_uri: '',
        grant_type: 'authorization_code'
      }).toString()
    });

    const tokenData: any = await tokenRes.json();
    if (!tokenRes.ok || !tokenData.access_token) {
      throw new Error(tokenData.error_description || tokenData.error || 'Failed to exchange Google serverAuthCode');
    }

    const refreshToken = String(tokenData.refresh_token || '');
    if (!refreshToken) {
      throw new Error('Google did not return a refresh token. Please sign out and try again.');
    }

    let email: string | null = null;
    try {
      const userRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` }
      });
      if (userRes.ok) {
        const userInfo: any = await userRes.json();
        email = userInfo.email || null;
      }
    } catch {
      // optional email lookup
    }

    return { refreshToken, email };
  }

  public consumePendingAuth(state: string): { refreshToken: string; email: string | null } | null {
    const entry = this.pendingAuth.get(state);
    if (!entry) return null;
    this.pendingAuth.delete(state);
    if (entry.expiresAt < Date.now()) return null;
    return { refreshToken: entry.refreshToken, email: entry.email };
  }

  public async getAccessToken(refreshToken: string): Promise<string> {
    const cached = this.accessTokenCache.get(refreshToken);
    if (cached && cached.expiresAt > Date.now() + 60_000) {
      return cached.token;
    }

    const creds = this.getOAuthCredentials();
    if (!creds) {
      throw new Error('Google OAuth credentials are not configured on the backend.');
    }

    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token'
      }).toString()
    });

    const data: any = await res.json();
    if (!res.ok || !data.access_token) {
      throw new Error(data.error_description || data.error || 'Google Drive token refresh failed');
    }

    const expiresInMs = Number(data.expires_in || 3500) * 1000;
    this.accessTokenCache.set(refreshToken, {
      token: data.access_token,
      expiresAt: Date.now() + expiresInMs
    });
    return data.access_token;
  }

  private async findOrCreateFolder(
    accessToken: string,
    folderName: string,
    parentId?: string
  ): Promise<string> {
    const escaped = folderName.replace(/'/g, "\\'");
    const parentClause = parentId ? ` and '${parentId}' in parents` : ` and 'root' in parents`;
    const q = `mimeType='application/vnd.google-apps.folder' and name='${escaped}' and trashed=false${parentClause}`;

    const searchRes = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=5`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    const searchData: any = await searchRes.json();
    if (searchRes.ok && Array.isArray(searchData.files) && searchData.files.length > 0) {
      return searchData.files[0].id;
    }

    const createRes = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        name: folderName,
        mimeType: 'application/vnd.google-apps.folder',
        ...(parentId ? { parents: [parentId] } : {})
      })
    });

    const created: any = await createRes.json();
    if (!createRes.ok || !created.id) {
      throw new Error(created.error?.message || `Failed to create Google Drive folder "${folderName}"`);
    }
    return created.id;
  }

  /**
   * Ensures `<ROOT_FOLDER_NAME>/<envSegment>` (e.g. `GoalCast Studio/dev` or `GoalCast Studio/prod`)
   * exists in the user's own Google Drive and returns the leaf folder ID.
   */
  public async ensureEnvFolder(
    accessToken: string,
    envOverride?: 'prod' | 'dev'
  ): Promise<{ folderId: string; folderPath: string }> {
    const envSegment = envOverride || getDriveEnvSegment();
    const rootId = await this.findOrCreateFolder(accessToken, ROOT_FOLDER_NAME);
    const envId = await this.findOrCreateFolder(accessToken, envSegment, rootId);
    return {
      folderId: envId,
      folderPath: `${ROOT_FOLDER_NAME}/${envSegment}`
    };
  }

  private async findFileInFolder(
    accessToken: string,
    folderId: string,
    filename: string
  ): Promise<{ id: string; name: string; size?: string; mimeType?: string } | null> {
    const escaped = filename.replace(/'/g, "\\'");
    const q = `name='${escaped}' and '${folderId}' in parents and trashed=false`;
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,size,mimeType)&pageSize=1`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    const data: any = await res.json();
    if (res.ok && Array.isArray(data.files) && data.files.length > 0) {
      return data.files[0];
    }
    return null;
  }

  public async uploadBuffer(
    refreshToken: string,
    filename: string,
    buffer: Buffer,
    contentType = 'video/mp4',
    envOverride?: 'prod' | 'dev'
  ): Promise<{ fileId: string; filename: string; folderPath: string; sizeBytes: number }> {
    const accessToken = await this.getAccessToken(refreshToken);
    const safeName = sanitizeDriveFilename(filename);
    const { folderId, folderPath } = await this.ensureEnvFolder(accessToken, envOverride);

    // Replace existing file with the same name so re-renders don't create duplicates
    const existing = await this.findFileInFolder(accessToken, folderId, safeName);

    const initUrl = existing
      ? `https://www.googleapis.com/upload/drive/v3/files/${existing.id}?uploadType=resumable`
      : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable';

    const initRes = await fetch(initUrl, {
      method: existing ? 'PATCH' : 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': contentType,
        'X-Upload-Content-Length': String(buffer.length)
      },
      body: JSON.stringify(
        existing ? { name: safeName } : { name: safeName, parents: [folderId] }
      )
    });

    const uploadUri = initRes.headers.get('location');
    if (!initRes.ok || !uploadUri) {
      const errText = await initRes.text().catch(() => '');
      throw new Error(`Google Drive resumable init failed (${initRes.status}): ${errText}`);
    }

    const putRes = await fetch(uploadUri, {
      method: 'PUT',
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(buffer.length)
      },
      body: new Uint8Array(buffer)
    });

    const uploaded: any = await putRes.json().catch(() => ({}));
    if (!putRes.ok || !uploaded.id) {
      throw new Error(uploaded.error?.message || `Google Drive upload failed (${putRes.status})`);
    }

    return {
      fileId: uploaded.id,
      filename: safeName,
      folderPath,
      sizeBytes: buffer.length
    };
  }

  public async uploadLocalFile(
    refreshToken: string,
    localPath: string,
    filename: string,
    contentType = 'video/mp4',
    envOverride?: 'prod' | 'dev'
  ): Promise<{ fileId: string; filename: string; folderPath: string; sizeBytes: number }> {
    if (!fs.existsSync(localPath)) {
      throw new Error(`Local file not found: ${localPath}`);
    }
    const buffer = fs.readFileSync(localPath);
    return this.uploadBuffer(refreshToken, filename, buffer, contentType, envOverride);
  }

  public async streamFile(
    refreshToken: string,
    filename: string,
    req: Request,
    res: Response,
    envOverride?: 'prod' | 'dev'
  ): Promise<void> {
    const accessToken = await this.getAccessToken(refreshToken);
    const safeName = sanitizeDriveFilename(filename);
    const { folderId } = await this.ensureEnvFolder(accessToken, envOverride);
    const file = await this.findFileInFolder(accessToken, folderId, safeName);

    if (!file) {
      res.status(404).json({ error: `File "${safeName}" not found in Google Drive` });
      return;
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${accessToken}`
    };
    if (req.headers.range) {
      headers.Range = String(req.headers.range);
    }

    const driveRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${file.id}?alt=media`,
      { headers }
    );

    if (!driveRes.ok && driveRes.status !== 206) {
      res.status(driveRes.status).json({ error: 'Failed to stream file from Google Drive' });
      return;
    }

    const outHeaders: Record<string, string> = {
      'Content-Type': driveRes.headers.get('content-type') || file.mimeType || 'video/mp4',
      'Accept-Ranges': 'bytes'
    };
    const contentLength = driveRes.headers.get('content-length');
    const contentRange = driveRes.headers.get('content-range');
    if (contentLength) outHeaders['Content-Length'] = contentLength;
    if (contentRange) outHeaders['Content-Range'] = contentRange;

    res.writeHead(driveRes.status, outHeaders);

    if (!driveRes.body) {
      res.end();
      return;
    }

    const reader = driveRes.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(Buffer.from(value));
      }
    } finally {
      res.end();
    }
  }

  public async deleteGroupFiles(
    refreshToken: string,
    groupId: string,
    envOverride?: 'prod' | 'dev'
  ): Promise<number> {
    const accessToken = await this.getAccessToken(refreshToken);
    const { folderId } = await this.ensureEnvFolder(accessToken, envOverride);
    const escaped = groupId.replace(/'/g, "\\'");
    const q = `'${folderId}' in parents and name contains '${escaped}' and trashed=false`;

    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=20`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    const data: any = await res.json();
    const files: any[] = Array.isArray(data.files) ? data.files : [];

    let deleted = 0;
    for (const f of files) {
      const delRes = await fetch(`https://www.googleapis.com/drive/v3/files/${f.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      if (delRes.ok || delRes.status === 204) deleted++;
    }
    return deleted;
  }
}

export const googleDriveService = new GoogleDriveService();
