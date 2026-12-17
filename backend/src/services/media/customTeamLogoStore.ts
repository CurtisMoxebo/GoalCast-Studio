import fs from 'fs';
import path from 'path';
import { assetsManager } from '../video/assetsManager';

const CUSTOM_TEAM_LOGOS_FILE = 'custom_team_logos.json';

export function normalizeTeamLogoKey(teamName: string): string {
  return teamName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

class CustomTeamLogoStore {
  private getFilePath(): string {
    return path.join(assetsManager.getResourcesDir(), CUSTOM_TEAM_LOGOS_FILE);
  }

  public getAll(): Record<string, string> {
    try {
      const p = this.getFilePath();
      if (fs.existsSync(p)) {
        const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          return parsed as Record<string, string>;
        }
      }
    } catch (err: any) {
      console.warn('[CustomTeamLogoStore] Failed to read custom_team_logos.json:', err?.message);
    }
    return {};
  }

  public getLogo(teamName: string): string | null {
    const key = normalizeTeamLogoKey(teamName);
    if (!key) return null;
    const all = this.getAll();
    return all[key] || null;
  }

  public setLogo(teamName: string, logoUrl: string): { key: string; logoUrl: string } {
    const key = normalizeTeamLogoKey(teamName);
    const cleanedUrl = logoUrl.trim();
    if (!key) {
      throw new Error('Team name is required.');
    }
    if (!/^https?:\/\/.+/i.test(cleanedUrl)) {
      throw new Error('Logo URL must start with http:// or https://');
    }

    const dir = assetsManager.getResourcesDir();
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    const all = this.getAll();
    all[key] = cleanedUrl;
    fs.writeFileSync(this.getFilePath(), JSON.stringify(all, null, 2), 'utf8');
    return { key, logoUrl: cleanedUrl };
  }
}

export const customTeamLogoStore = new CustomTeamLogoStore();
