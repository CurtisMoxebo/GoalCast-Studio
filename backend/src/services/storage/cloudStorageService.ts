import { Storage, Bucket } from '@google-cloud/storage';
import { Request, Response } from 'express';
import fs from 'fs';

export interface CloudStorageStatus {
  configured: boolean;
  connected: boolean;
  bucketName: string | null;
  folderPrefix: string;
  error?: string;
}

export function getCloudStorageEnv(): 'prod' | 'dev' {
  const explicit = (process.env.GCS_ENV || '').trim().toLowerCase();
  if (explicit === 'prod' || explicit === 'production') return 'prod';
  if (explicit === 'dev' || explicit === 'development') return 'dev';
  return process.env.NODE_ENV === 'production' ? 'prod' : 'dev';
}

export function normalizeFolderPrefix(raw?: string | null): string {
  const envSegment = getCloudStorageEnv();
  const fallback = process.env.GCS_FOLDER_PREFIX || 'goalcast-studio/';
  const base = (raw && raw.trim() ? raw.trim() : fallback)
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/\.\./g, '')
    .replace(/\/+/g, '/');
  const withSlash = !base ? 'goalcast-studio/' : base.endsWith('/') ? base : `${base}/`;

  // Always isolate dev vs prod folders unless already scoped to /prod/ or /dev/
  if (/(^|\/)(prod|dev)\/$/.test(withSlash)) {
    return withSlash;
  }
  return `${withSlash}${envSegment}/`;
}

export function sanitizeCloudFilename(raw: string): string {
  const base = raw.replace(/\\/g, '/').split('/').pop() || '';
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new Error('Invalid filename');
  }
  return cleaned;
}

class CloudStorageService {
  private storageClient: Storage | null = null;
  private cachedKeySignature: string | null = null;

  private getBucketName(): string | null {
    const name = process.env.GCS_BUCKET_NAME?.trim();
    return name || null;
  }

  public isConfigured(): boolean {
    return Boolean(this.getBucketName());
  }

  private getClient(): Storage {
    const keyFile = process.env.GCS_KEY_FILE?.trim() || process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim() || '';
    const keyJson = process.env.GCS_CREDENTIALS_JSON?.trim() || '';
    const projectId = process.env.GCS_PROJECT_ID?.trim() || '';
    const sig = `${projectId}|${keyFile}|${keyJson.length}`;

    if (this.storageClient && this.cachedKeySignature === sig) {
      return this.storageClient;
    }

    const opts: Record<string, any> = {};
    if (projectId) opts.projectId = projectId;

    if (keyJson) {
      opts.credentials = JSON.parse(keyJson);
    } else if (keyFile) {
      opts.keyFilename = keyFile;
    }

    this.storageClient = new Storage(opts);
    this.cachedKeySignature = sig;
    return this.storageClient;
  }

  private getBucket(): Bucket {
    const bucketName = this.getBucketName();
    if (!bucketName) {
      throw new Error(
        'Google Cloud Storage is not configured. Set GCS_BUCKET_NAME (and GCS_KEY_FILE or GCS_CREDENTIALS_JSON) in backend/.env.'
      );
    }
    return this.getClient().bucket(bucketName);
  }

  public async getStatus(folderPrefix?: string): Promise<CloudStorageStatus> {
    const bucketName = this.getBucketName();
    const prefix = normalizeFolderPrefix(folderPrefix);

    if (!bucketName) {
      return {
        configured: false,
        connected: false,
        bucketName: null,
        folderPrefix: prefix,
        error: 'GCS_BUCKET_NAME is not set in backend/.env'
      };
    }

    try {
      const bucket = this.getBucket();
      const [exists] = await bucket.exists();
      if (!exists) {
        return {
          configured: true,
          connected: false,
          bucketName,
          folderPrefix: prefix,
          error: `Bucket "${bucketName}" was not found or access was denied.`
        };
      }
      return {
        configured: true,
        connected: true,
        bucketName,
        folderPrefix: prefix
      };
    } catch (err: any) {
      return {
        configured: true,
        connected: false,
        bucketName,
        folderPrefix: prefix,
        error: err?.message || 'Failed to connect to Google Cloud Storage'
      };
    }
  }

  public async uploadBuffer(
    filename: string,
    buffer: Buffer,
    contentType = 'video/mp4',
    folderPrefix?: string
  ): Promise<{ objectPath: string; sizeBytes: number; bucketName: string }> {
    const bucket = this.getBucket();
    const safeName = sanitizeCloudFilename(filename);
    const prefix = normalizeFolderPrefix(folderPrefix);
    const objectPath = `${prefix}${safeName}`;
    const file = bucket.file(objectPath);

    await file.save(buffer, {
      resumable: buffer.length > 5 * 1024 * 1024,
      metadata: {
        contentType,
        cacheControl: 'private, max-age=3600'
      }
    });

    return {
      objectPath,
      sizeBytes: buffer.length,
      bucketName: bucket.name
    };
  }

  public async uploadLocalFile(
    localPath: string,
    filename: string,
    contentType = 'video/mp4',
    folderPrefix?: string
  ): Promise<{ objectPath: string; sizeBytes: number; bucketName: string }> {
    if (!fs.existsSync(localPath)) {
      throw new Error(`Local file not found: ${localPath}`);
    }
    const stat = fs.statSync(localPath);
    const bucket = this.getBucket();
    const safeName = sanitizeCloudFilename(filename);
    const prefix = normalizeFolderPrefix(folderPrefix);
    const objectPath = `${prefix}${safeName}`;

    await bucket.upload(localPath, {
      destination: objectPath,
      metadata: {
        contentType,
        cacheControl: 'private, max-age=3600'
      }
    });

    return {
      objectPath,
      sizeBytes: stat.size,
      bucketName: bucket.name
    };
  }

  public async listFiles(folderPrefix?: string): Promise<Array<{ name: string; sizeBytes: number; updated?: string }>> {
    const bucket = this.getBucket();
    const prefix = normalizeFolderPrefix(folderPrefix);
    const [files] = await bucket.getFiles({ prefix });

    return files
      .filter((f) => !f.name.endsWith('/'))
      .map((f) => ({
        name: f.name.slice(prefix.length),
        sizeBytes: Number(f.metadata?.size || 0),
        updated: f.metadata?.updated
      }));
  }

  public async streamFile(
    filename: string,
    req: Request,
    res: Response,
    folderPrefix?: string
  ): Promise<void> {
    const bucket = this.getBucket();
    const safeName = sanitizeCloudFilename(filename);
    const prefix = normalizeFolderPrefix(folderPrefix);
    const objectPath = `${prefix}${safeName}`;
    const file = bucket.file(objectPath);

    const [exists] = await file.exists();
    if (!exists) {
      res.status(404).json({ error: `Cloud file not found: ${objectPath}` });
      return;
    }

    const [metadata] = await file.getMetadata();
    const totalSize = Number(metadata.size || 0);
    const contentType = String(metadata.contentType || 'video/mp4');
    const rangeHeader = req.headers.range;

    if (rangeHeader && totalSize > 0) {
      const parts = rangeHeader.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : totalSize - 1;

      if (isNaN(start) || start < 0 || start >= totalSize || end >= totalSize || start > end) {
        res.status(416).set('Content-Range', `bytes */${totalSize}`).end();
        return;
      }

      const chunkSize = end - start + 1;
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${totalSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunkSize,
        'Content-Type': contentType
      });

      file.createReadStream({ start, end }).on('error', () => {
        if (!res.headersSent) res.status(500).end();
      }).pipe(res);
      return;
    }

    res.writeHead(200, {
      'Content-Length': totalSize,
      'Accept-Ranges': 'bytes',
      'Content-Type': contentType
    });

    file.createReadStream().on('error', () => {
      if (!res.headersSent) res.status(500).end();
    }).pipe(res);
  }

  public async deleteGroupFiles(groupId: string, folderPrefix?: string): Promise<number> {
    const bucket = this.getBucket();
    const prefix = normalizeFolderPrefix(folderPrefix);
    const [files] = await bucket.getFiles({ prefix });

    let deleted = 0;
    for (const f of files) {
      if (f.name.includes(groupId)) {
        await f.delete({ ignoreNotFound: true });
        deleted++;
      }
    }
    return deleted;
  }
}

export const cloudStorageService = new CloudStorageService();
