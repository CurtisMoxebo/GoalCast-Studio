import fs from 'fs';
import os from 'os';
import path from 'path';
import { DirectMediaType } from './types';

export interface LastDirectPostRecord {
  platform: string;
  remotePostId?: string;
  remoteUrl?: string;
  previewText: string;
  mediaType: DirectMediaType;
  postedAt: string;
}

const STORE_FILENAME = 'direct_post_last.json';

function getStorePath(): string {
  const dir = path.join(os.tmpdir(), 'goalcast_render');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return path.join(dir, STORE_FILENAME);
}

class LastDirectPostStore {
  private cache: Record<string, LastDirectPostRecord> | null = null;

  private load(): Record<string, LastDirectPostRecord> {
    if (this.cache) return this.cache;
    try {
      const filePath = getStorePath();
      if (fs.existsSync(filePath)) {
        const raw = fs.readFileSync(filePath, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          this.cache = parsed;
          return this.cache!;
        }
      }
    } catch (err: any) {
      console.warn('[LastDirectPostStore] Failed to load last posts:', err?.message);
    }
    this.cache = {};
    return this.cache;
  }

  private persist(): void {
    try {
      const filePath = getStorePath();
      fs.writeFileSync(filePath, JSON.stringify(this.cache || {}, null, 2), 'utf8');
    } catch (err: any) {
      console.warn('[LastDirectPostStore] Failed to persist last posts:', err?.message);
    }
  }

  public getAll(): Record<string, LastDirectPostRecord> {
    return { ...this.load() };
  }

  public get(platformId: string): LastDirectPostRecord | undefined {
    return this.load()[platformId];
  }

  public set(record: LastDirectPostRecord): void {
    const map = this.load();
    map[record.platform] = record;
    this.persist();
  }
}

export const lastDirectPostStore = new LastDirectPostStore();
