import * as FileSystem from 'expo-file-system/legacy';
import { PROD_API_HOST } from '../constants/config';
import { mobileApi } from './api';

export type DriveEnvironment = 'prod' | 'dev';

export interface CloudStorageSettings {
  enabled: boolean;
  refreshToken: string | null;
  email: string | null;
}

export function getDriveEnvForApi(apiUrl?: string): DriveEnvironment {
  const target = (apiUrl || mobileApi.getBaseUrl() || '').trim();
  const isProd = target === PROD_API_HOST || target.includes('moxebocurtis.com');
  return isProd ? 'prod' : 'dev';
}

export function getDriveFolderDisplay(apiUrl?: string): string {
  return `GoalCast Studio/${getDriveEnvForApi(apiUrl)}`;
}

const DEFAULT_SETTINGS: CloudStorageSettings = {
  enabled: false,
  refreshToken: null,
  email: null
};

class CloudSettingsStore {
  private settings: CloudStorageSettings = { ...DEFAULT_SETTINGS };
  private hydrated = false;

  private getFilePath(): string | null {
    if (!FileSystem.documentDirectory) return null;
    return `${FileSystem.documentDirectory}goalcast_cloud_settings.json`;
  }

  public async load(): Promise<CloudStorageSettings> {
    if (this.hydrated) return { ...this.settings };
    try {
      const path = this.getFilePath();
      if (path) {
        const info = await FileSystem.getInfoAsync(path);
        if (info.exists) {
          const raw = await FileSystem.readAsStringAsync(path);
          const parsed = JSON.parse(raw);
          this.settings = {
            enabled: Boolean(parsed?.enabled),
            refreshToken: typeof parsed?.refreshToken === 'string' && parsed.refreshToken.trim()
              ? parsed.refreshToken.trim()
              : null,
            email: typeof parsed?.email === 'string' && parsed.email.trim()
              ? parsed.email.trim()
              : null
          };
        }
      }
    } catch (err) {
      console.warn('[CloudSettingsStore] Failed to load settings:', err);
    }
    this.hydrated = true;
    return { ...this.settings };
  }

  public get(): CloudStorageSettings {
    return { ...this.settings };
  }

  public isCloudOnlyEnabled(): boolean {
    return Boolean(this.settings.enabled && this.settings.refreshToken);
  }

  public isSignedIn(): boolean {
    return Boolean(this.settings.refreshToken);
  }

  public getRefreshToken(): string | null {
    return this.settings.refreshToken;
  }

  public getDriveEnv(apiUrl?: string): DriveEnvironment {
    return getDriveEnvForApi(apiUrl);
  }

  public async save(next: Partial<CloudStorageSettings>): Promise<CloudStorageSettings> {
    this.settings = {
      enabled: next.enabled !== undefined ? Boolean(next.enabled) : this.settings.enabled,
      refreshToken:
        next.refreshToken !== undefined
          ? next.refreshToken && next.refreshToken.trim()
            ? next.refreshToken.trim()
            : null
          : this.settings.refreshToken,
      email:
        next.email !== undefined
          ? next.email && next.email.trim()
            ? next.email.trim()
            : null
          : this.settings.email
    };
    this.hydrated = true;

    try {
      const path = this.getFilePath();
      if (path) {
        await FileSystem.writeAsStringAsync(path, JSON.stringify(this.settings));
      }
    } catch (err) {
      console.warn('[CloudSettingsStore] Failed to persist settings:', err);
    }
    return { ...this.settings };
  }

  public async clearAccount(): Promise<CloudStorageSettings> {
    return this.save({
      enabled: false,
      refreshToken: null,
      email: null
    });
  }
}

export const cloudSettingsStore = new CloudSettingsStore();
