import { API_BASE_URL, PROD_API_HOST } from '../constants/config';
import {
  UpcomingGame,
  BettingCategory,
  BettingOption,
  MediaAsset,
  VoiceOption,
  HistoryItem,
  PredictionSelection,
  MatchAnalyticsResponse
} from '../types';

export class MobileApiService {
  private baseUrl: string;
  private mediaAssetsListeners = new Set<() => void>();

  constructor(baseUrl = API_BASE_URL) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
  }

  onMediaAssetsChanged(listener: () => void): () => void {
    this.mediaAssetsListeners.add(listener);
    return () => {
      this.mediaAssetsListeners.delete(listener);
    };
  }

  notifyMediaAssetsChanged(): void {
    this.mediaAssetsListeners.forEach((fn) => {
      try {
        fn();
      } catch {}
    });
  }

  getBaseUrl(): string {
    return this.baseUrl;
  }

  setBaseUrl(url: string): void {
    if (url && typeof url === 'string') {
      this.baseUrl = url.trim().replace(/\/$/, '');
      this.notifyMediaAssetsChanged();
    }
  }

  async checkHealth(): Promise<{ ok: boolean; status?: number; error?: string }> {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 4000);
      const res = await fetch(`${this.baseUrl}/api/predictions/options`, {
        signal: controller.signal
      });
      clearTimeout(timeoutId);
      return { ok: res.ok, status: res.status };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Connection failed' };
    }
  }

  async fetchGames(date: string, timezone: string): Promise<UpcomingGame[]> {
    const url = `${this.baseUrl}/api/games?date=${encodeURIComponent(date)}&timezone=${encodeURIComponent(timezone)}`;
    const res = await fetch(url);
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `Failed to fetch games (Status ${res.status})`);
    }
    const data = await res.json();
    return data.games || [];
  }

  async fetchBettingOptions(): Promise<{
    categories: BettingCategory[];
    options: BettingOption[];
    rules: { maxSelectionsPerGame: number; maxGamesPredicted: number };
  }> {
    const res = await fetch(`${this.baseUrl}/api/predictions/options`);
    if (!res.ok) throw new Error('Failed to load betting options');
    return res.json();
  }

  async fetchMediaAssets(): Promise<{
    backgroundVideos: MediaAsset[];
    backgroundAudio: MediaAsset[];
    voices: VoiceOption[];
    defaultSettings: any;
  }> {
    const res = await fetch(`${this.baseUrl}/api/media/assets`);
    if (!res.ok) throw new Error('Failed to load media assets');
    return res.json();
  }

  async requestAiPredictions(games: UpcomingGame[]): Promise<{
    gameId: string;
    predictions: { category: any; code: string; label: string; spokenText: string }[];
  }[]> {
    const res = await fetch(`${this.baseUrl}/api/predictions/ai`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ games })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Failed to generate AI predictions');
    }
    const data = await res.json();
    return data.predictions || [];
  }

  async requestPredictionReason(
    game: UpcomingGame,
    selections: PredictionSelection[]
  ): Promise<string> {
    const res = await fetch(`${this.baseUrl}/api/predictions/reason`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ game, selections })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Failed to generate AI prediction reason');
    }
    const data = await res.json();
    return data.reason || '';
  }

  async generatePreviewVideo(payload: {
    targetDate: string;
    games: any[];
    backgroundVideo: string;
    backgroundAudio: string;
    voiceActor: string;
    customIntroSpeech?: string;
    thumbnailTimestamp: number;
    description: string;
    scheduledPostTime?: string;
  }): Promise<{ jobId: string; groupId: string; status: string }> {
    const res = await fetch(`${this.baseUrl}/api/predictions/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Failed to start video preview generation');
    }
    return res.json();
  }

  async generateRecapVideo(payload: {
    groupId: string;
    backgroundVideo: string;
    backgroundAudio: string;
    voiceActor: string;
    customIntroSpeech?: string;
    thumbnailTimestamp: number;
    description?: string;
    scheduledPostTime?: string;
  }): Promise<{ jobId: string; groupId: string; videoType: 'RECAP'; status: string }> {
    const res = await fetch(`${this.baseUrl}/api/video/recap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Failed to start recap video generation');
    }
    return res.json();
  }

  async requestAiCorrectScores(games: UpcomingGame[]): Promise<
    Array<{
      gameId: string;
      homeTeam: string;
      awayTeam: string;
      homeScore: number;
      awayScore: number;
      confidence?: number;
      reason?: string;
    }>
  > {
    const res = await fetch(`${this.baseUrl}/api/predictions/ai-correct-scores`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ games })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Failed to generate AI correct score predictions');
    }
    return data.predictions || [];
  }

  async generateCorrectScoreVideo(payload: {
    targetDate: string;
    games: Array<{
      homeTeam: string;
      homeTeamLogo?: string;
      awayTeam: string;
      awayTeamLogo?: string;
      competition: string;
      competitionLogo?: string;
      kickoffTime: string;
      predictedHomeScore: number;
      predictedAwayScore: number;
      reason?: string;
    }>;
    backgroundVideo: string;
    backgroundAudio: string;
    voiceActor: string;
    customIntroSpeech?: string;
    thumbnailTimestamp: number;
    description: string;
    scheduledPostTime?: string;
  }): Promise<{ jobId: string; groupId: string; videoType: 'CORRECT_SCORE'; status: string }> {
    const res = await fetch(`${this.baseUrl}/api/video/correct-score`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Failed to start correct score video generation');
    }
    return res.json();
  }

  async generateSimulationVideo(payload: {
    homeTeam: string;
    awayTeam: string;
    homeTeamLogo?: string;
    awayTeamLogo?: string;
    homeTeamColor?: string;
    awayTeamColor?: string;
    competition: string;
    competitionLogo?: string;
    targetDate?: string;
    kickoffTime?: string;
    durationSeconds?: number;
  }): Promise<{ jobId: string; videoType: 'SIMULATION'; status: string }> {
    const res = await fetch(`${this.baseUrl}/api/video/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Failed to start match simulation video');
    }
    return res.json();
  }

  async scheduleSocialPost(payload: {
    groupId: string;
    jobId?: string;
    scheduledPostTime?: string;
    isInstant?: boolean;
    description?: string;
    thumbnailTimestamp?: number;
    platforms?: string[];
    isPrivate?: boolean;
  }): Promise<{ success: boolean; message: string; pipeline: any }> {
    const res = await fetch(`${this.baseUrl}/api/social/schedule`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || data.details || 'Failed to schedule social media post');
    }
    return data;
  }

  async getSocialPipeline(groupId: string): Promise<{ success: boolean; pipeline: any }> {
    const res = await fetch(`${this.baseUrl}/api/social/pipeline/${groupId}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Failed to fetch social pipeline');
    }
    return data;
  }

  async getJobProgress(jobId: string): Promise<{
    status: 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED';
    percent: number;
    message: string;
    error?: string;
  }> {
    const res = await fetch(`${this.baseUrl}/api/video/progress/${jobId}`);
    if (!res.ok) throw new Error('Failed to fetch job progress');
    return res.json();
  }

  getVideoDownloadUrl(jobId: string): string {
    return `${this.baseUrl}/api/video/download/${jobId}`;
  }

  async checkCloudStorageStatus(folderPrefix?: string): Promise<{
    configured: boolean;
    connected: boolean;
    bucketName: string | null;
    folderPrefix: string;
    error?: string;
  }> {
    const q = folderPrefix ? `?folderPrefix=${encodeURIComponent(folderPrefix)}` : '';
    const res = await fetch(`${this.baseUrl}/api/cloud-storage/status${q}`);
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Failed to check Google Cloud Storage status');
    }
    return {
      configured: Boolean(data.configured),
      connected: Boolean(data.connected),
      bucketName: data.bucketName || null,
      folderPrefix: data.folderPrefix || folderPrefix || 'goalcast-studio/',
      error: data.error
    };
  }

  async uploadJobToCloud(params: {
    jobId?: string;
    groupId?: string | null;
    filename?: string;
    folderPrefix?: string;
  }): Promise<{ objectPath: string; filename: string; bucketName: string }> {
    const res = await fetch(`${this.baseUrl}/api/cloud-storage/upload-job`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params)
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Failed to upload video to Google Cloud Storage');
    }
    return data;
  }

  async uploadLocalFileToCloud(
    localUri: string,
    filename: string,
    folderPrefix?: string
  ): Promise<{ objectPath: string; filename: string; bucketName: string }> {
    const params = new URLSearchParams({ filename });
    if (folderPrefix) params.append('folderPrefix', folderPrefix);
    const url = `${this.baseUrl}/api/cloud-storage/upload-raw?${params.toString()}`;

    const fileRes = await fetch(localUri);
    const blob = await fileRes.blob();
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'video/mp4' },
      body: blob
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || `Failed to migrate ${filename} to Google Cloud Storage`);
    }
    return data;
  }

  getCloudStreamUrl(filename: string, folderPrefix?: string): string {
    const q = folderPrefix ? `?folderPrefix=${encodeURIComponent(folderPrefix)}` : '';
    return `${this.baseUrl}/api/cloud-storage/stream/${encodeURIComponent(filename)}${q}`;
  }

  async deleteCloudVideoForGroup(groupId: string, folderPrefix?: string): Promise<void> {
    const q = folderPrefix ? `?folderPrefix=${encodeURIComponent(folderPrefix)}` : '';
    await fetch(`${this.baseUrl}/api/cloud-storage/group/${encodeURIComponent(groupId)}${q}`, {
      method: 'DELETE'
    });
  }

  getThumbnailUrl(jobId: string): string {
    return `${this.baseUrl}/api/video/thumbnail/${jobId}`;
  }

  getMediaAssetUrl(filename: string): string {
    return `${this.baseUrl}/api/media/stream/${encodeURIComponent(filename)}`;
  }

  getVoicePreviewUrl(voiceId: string): string {
    return `${this.baseUrl}/api/media/voice-preview/${encodeURIComponent(voiceId)}`;
  }

  getCustomMediaUploadUrl(type: 'video' | 'audio', filename: string): string {
    return `${this.baseUrl}/api/media/upload-custom?type=${encodeURIComponent(type)}&filename=${encodeURIComponent(filename)}`;
  }

  getDirectPostUploadUrl(mediaType: 'photo' | 'video', filename: string): string {
    return `${this.baseUrl}/api/direct-post/upload?mediaType=${encodeURIComponent(mediaType)}&filename=${encodeURIComponent(filename)}`;
  }

  async fetchDirectPostPlatforms(): Promise<{
    enabledMediaTypes: ('text' | 'photo' | 'video')[];
    platforms: Array<{
      id: string;
      name: string;
      subtitle: string;
      color: string;
      supportedMediaTypes: ('text' | 'photo' | 'video')[];
      configured: boolean;
    }>;
    lastPosts?: Record<string, {
      platform: string;
      remotePostId?: string;
      remoteUrl?: string;
      previewText: string;
      mediaType: 'text' | 'photo' | 'video';
      postedAt: string;
    }>;
  }> {
    const res = await fetch(`${this.baseUrl}/api/direct-post/platforms`);
    if (!res.ok) throw new Error('Failed to load social platforms');
    return res.json();
  }

  async uploadDirectPostMedia(
    localUri: string,
    mediaType: 'photo' | 'video',
    filename: string
  ): Promise<{ mediaToken: string; sizeBytes: number }> {
    const url = this.getDirectPostUploadUrl(mediaType, filename);
    const extMatch = filename.match(/\.[a-zA-Z0-9]+$/);
    const ext = extMatch ? extMatch[0].toLowerCase() : mediaType === 'photo' ? '.jpg' : '.mp4';

    try {
      const FileSystem = await import('expo-file-system/legacy');
      let uploadUri = localUri;
      let tempCacheUri: string | null = null;

      if (FileSystem.cacheDirectory) {
        const candidate = `${FileSystem.cacheDirectory}goalcast_direct_${Date.now()}${ext}`;
        try {
          await FileSystem.copyAsync({ from: localUri, to: candidate });
          uploadUri = candidate;
          tempCacheUri = candidate;
        } catch {
          uploadUri = localUri;
        }
      }

      try {
        const result = await FileSystem.uploadAsync(url, uploadUri, {
          httpMethod: 'POST',
          uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
          headers: {
            'Content-Type': 'application/octet-stream'
          }
        });

        let parsed: any = {};
        try {
          parsed = JSON.parse(result.body || '{}');
        } catch {}

        if (result.status < 200 || result.status >= 300 || !parsed.mediaToken) {
          throw new Error(parsed.error || `Failed to upload ${mediaType} (Status ${result.status})`);
        }
        return { mediaToken: parsed.mediaToken, sizeBytes: parsed.sizeBytes || 0 };
      } finally {
        if (tempCacheUri) {
          FileSystem.deleteAsync(tempCacheUri, { idempotent: true }).catch(() => {});
        }
      }
    } catch (fsErr: any) {
      const localRes = await fetch(localUri);
      if (!localRes.ok) {
        throw new Error(fsErr?.message || `Could not read selected ${mediaType} from device.`);
      }
      const blob = await localRes.blob();
      const uploadRes = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream'
        },
        body: blob
      });

      const bodyText = await uploadRes.text();
      let parsed: any = {};
      try {
        parsed = JSON.parse(bodyText || '{}');
      } catch {}

      if (!uploadRes.ok || !parsed.mediaToken) {
        throw new Error(parsed.error || `Failed to upload ${mediaType} (Status ${uploadRes.status})`);
      }
      return { mediaToken: parsed.mediaToken, sizeBytes: parsed.sizeBytes || 0 };
    }
  }

  async publishDirectPost(payload: {
    mediaToken?: string;
    mediaType: 'text' | 'photo' | 'video';
    description: string;
    platforms: string[];
    referenceLastPost?: boolean;
  }): Promise<{
    success: boolean;
    results: Array<{
      platform: string;
      platformName: string;
      status: 'SUCCESS' | 'FAILED';
      remotePostId?: string;
      remoteUrl?: string;
      error?: string;
    }>;
    lastPosts?: Record<string, {
      platform: string;
      remotePostId?: string;
      remoteUrl?: string;
      previewText: string;
      mediaType: 'text' | 'photo' | 'video';
      postedAt: string;
    }>;
  }> {
    const res = await fetch(`${this.baseUrl}/api/direct-post/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Failed to publish post (Status ${res.status})`);
    }
    return data;
  }

  async uploadCustomMedia(
    localUri: string,
    type: 'video' | 'audio',
    filename: string
  ): Promise<{ token: string; sizeBytes: number }> {
    const url = this.getCustomMediaUploadUrl(type, filename);
    const extMatch = filename.match(/\.[a-zA-Z0-9]+$/);
    const ext = extMatch ? extMatch[0].toLowerCase() : type === 'video' ? '.mp4' : '.mp3';

    // 1. Try native Expo FileSystem upload (normalizing URI to a clean cache file first
    //    to avoid Android "Location isn't readable" errors on content:// or spaced URIs)
    try {
      const FileSystem = await import('expo-file-system/legacy');
      let uploadUri = localUri;
      let tempCacheUri: string | null = null;

      if (FileSystem.cacheDirectory) {
        const candidate = `${FileSystem.cacheDirectory}goalcast_upload_${Date.now()}${ext}`;
        try {
          await FileSystem.copyAsync({ from: localUri, to: candidate });
          uploadUri = candidate;
          tempCacheUri = candidate;
        } catch {
          // If copyAsync fails (e.g. already a direct file path), try original URI
          uploadUri = localUri;
        }
      }

      try {
        const result = await FileSystem.uploadAsync(url, uploadUri, {
          httpMethod: 'POST',
          uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
          headers: {
            'Content-Type': 'application/octet-stream'
          }
        });

        let parsed: any = {};
        try {
          parsed = JSON.parse(result.body || '{}');
        } catch {}

        if (result.status < 200 || result.status >= 300 || !parsed.token) {
          throw new Error(parsed.error || `Failed to upload custom ${type} (Status ${result.status})`);
        }
        return { token: parsed.token, sizeBytes: parsed.sizeBytes || 0 };
      } finally {
        if (tempCacheUri) {
          FileSystem.deleteAsync(tempCacheUri, { idempotent: true }).catch(() => {});
        }
      }
    } catch (fsErr: any) {
      // 2. Fallback: read local URI via fetch -> Blob and POST directly
      //    (works cleanly for Android content:// URIs and Web)
      const localRes = await fetch(localUri);
      if (!localRes.ok) {
        throw new Error(fsErr?.message || `Could not read selected ${type} file from device.`);
      }
      const blob = await localRes.blob();
      const uploadRes = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream'
        },
        body: blob
      });

      const bodyText = await uploadRes.text();
      let parsed: any = {};
      try {
        parsed = JSON.parse(bodyText || '{}');
      } catch {}

      if (!uploadRes.ok || !parsed.token) {
        throw new Error(parsed.error || `Failed to upload custom ${type} (Status ${uploadRes.status})`);
      }
      return { token: parsed.token, sizeBytes: parsed.sizeBytes || 0 };
    }
  }

  getRecapImageUrl(groupId: string, download = false): string {
    return `${this.baseUrl}/api/predictions/recap-image/${groupId}${download ? '?download=1' : ''}`;
  }

  async generateRecapImage(groupId: string): Promise<{ success: boolean; imageUrl: string }> {
    const res = await fetch(`${this.baseUrl}/api/predictions/recap-image/${groupId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Failed to generate recap image');
    }
    return data;
  }

  async updatePredictionStatus(
    target: string | string[],
    status: 'ACCEPTED' | 'CANCELLED' | 'DELETED'
  ): Promise<any> {
    const body = Array.isArray(target)
      ? { groupIds: target, status }
      : { groupId: target, status };

    const res = await fetch(`${this.baseUrl}/api/predictions/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    return res.json();
  }

  async fetchHistory(): Promise<HistoryItem[]> {
    const res = await fetch(`${this.baseUrl}/api/predictions/history`);
    if (!res.ok) return [];
    const data = await res.json();
    return data.history || [];
  }

  async updateGameScore(
    gameId: string,
    homeScore: number | null,
    awayScore: number | null
  ): Promise<{
    success: boolean;
    gameId: string;
    homeScore: number | null;
    awayScore: number | null;
    gameStatus: 'PENDING' | 'HIT' | 'MISS';
    groupId: string;
    groupOutcome: 'PENDING' | 'HIT' | 'MISS';
  }> {
    const res = await fetch(`${this.baseUrl}/api/predictions/game-score`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gameId, homeScore, awayScore })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Failed to update game score');
    }
    return data;
  }

  async fetchAiGroupScores(
    groupId: string
  ): Promise<{
    success: boolean;
    groupId: string;
    groupOutcome: 'PENDING' | 'HIT' | 'MISS';
    updatedCount: number;
    games: HistoryItem['games'];
  }> {
    const res = await fetch(`${this.baseUrl}/api/predictions/fetch-group-scores`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ groupId })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Failed to fetch AI scores for group');
    }
    return data;
  }

  async fetchMatchAnalytics(game: UpcomingGame): Promise<MatchAnalyticsResponse> {
    const res = await fetch(`${this.baseUrl}/api/games/analytics`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        gameId: game.id,
        homeTeam: game.homeTeam,
        awayTeam: game.awayTeam,
        competition: game.competition,
        kickoffTime: game.kickoffTime,
        espnEventId: game.espnEventId,
        espnLeagueCode: game.espnLeagueCode,
        homeTeamId: game.homeTeamId,
        awayTeamId: game.awayTeamId
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.analytics) {
      throw new Error(data.error || 'Failed to load match statistics');
    }
    return data.analytics;
  }

  async requestBestValuePicks(games: UpcomingGame[]): Promise<
    Array<{
      gameId: string;
      homeTeam: string;
      awayTeam: string;
      predictions: Array<{
        code: string;
        label: string;
        category: 'RESULT' | 'GOALS' | 'CORNERS';
        spokenText: string;
        probability?: number;
        decimalOdds?: number | null;
        expectedValue?: number | null;
      }>;
      reason?: string;
    }>
  > {
    const res = await fetch(`${this.baseUrl}/api/games/best-value-picks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ games })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Failed to compute best value predictions');
    }
    return data.predictions || [];
  }

  // =========================================================================
  // PER-USER GOOGLE DRIVE CLOUD-ONLY STORAGE
  // =========================================================================

  private getGoogleDriveOAuthBaseUrl(): string {
    // Google OAuth requires https:// for sensitive scopes; when running against a local http:// dev server,
    // use the production HTTPS callback to obtain the user's refresh token, then use the dev server for all Drive operations.
    if (this.baseUrl.startsWith('http://')) {
      return PROD_API_HOST;
    }
    return this.baseUrl;
  }

  async getGoogleDriveAuthUrl(state: string): Promise<{
    configured: boolean;
    authUrl?: string;
    redirectUri?: string;
    webClientId?: string | null;
    error?: string;
  }> {
    const oauthBase = this.getGoogleDriveOAuthBaseUrl();
    const res = await fetch(`${oauthBase}/api/google-drive/auth-url?state=${encodeURIComponent(state)}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { configured: false, error: data.error || 'Google Drive OAuth is not configured on backend.' };
    }
    return {
      configured: Boolean(data.configured ?? data.success ?? data.authUrl),
      authUrl: data.authUrl,
      redirectUri: data.redirectUri,
      webClientId: data.webClientId || null
    };
  }

  async exchangeGoogleDriveCode(
    serverAuthCode: string
  ): Promise<{ refreshToken: string; email: string | null }> {
    const res = await fetch(`${this.baseUrl}/api/google-drive/exchange-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ serverAuthCode })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.refreshToken) {
      throw new Error(data.error || 'Failed to exchange Google Sign-In code');
    }
    return {
      refreshToken: data.refreshToken,
      email: data.email ?? null
    };
  }

  async pollGoogleDriveAuth(state: string): Promise<{ ready: boolean; refreshToken?: string; email?: string | null }> {
    const oauthBase = this.getGoogleDriveOAuthBaseUrl();
    const res = await fetch(`${oauthBase}/api/google-drive/poll?state=${encodeURIComponent(state)}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ready: false };
    return {
      ready: Boolean(data.ready),
      refreshToken: data.refreshToken,
      email: data.email ?? null
    };
  }

  async checkGoogleDriveStatus(
    refreshToken: string | null,
    env: 'prod' | 'dev'
  ): Promise<{
    configured: boolean;
    connected: boolean;
    folderPath: string;
    fileCount?: number;
    error?: string;
  }> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (refreshToken) {
      headers['x-gdrive-refresh-token'] = refreshToken;
    }
    const res = await fetch(`${this.baseUrl}/api/google-drive/status`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ env })
    });
    const data = await res.json().catch(() => ({}));
    return {
      configured: Boolean(data.configured),
      connected: Boolean(data.connected),
      folderPath: data.folderPath || `GoalCast Studio/${env}`,
      fileCount: typeof data.fileCount === 'number' ? data.fileCount : undefined,
      error: data.error
    };
  }

  async uploadJobToGoogleDrive(params: {
    refreshToken: string;
    jobId: string;
    groupId: string;
    filename?: string;
    env: 'prod' | 'dev';
  }): Promise<{
    success: boolean;
    fileId: string;
    filename: string;
    folderPath: string;
    sizeBytes: number;
  }> {
    const res = await fetch(`${this.baseUrl}/api/google-drive/upload-job`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-gdrive-refresh-token': params.refreshToken
      },
      body: JSON.stringify({
        jobId: params.jobId,
        groupId: params.groupId,
        filename: params.filename,
        env: params.env
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Failed to upload video to Google Drive');
    }
    return data;
  }

  async uploadLocalFileToGoogleDrive(
    refreshToken: string,
    localUri: string,
    filename: string,
    env: 'prod' | 'dev'
  ): Promise<{
    success: boolean;
    fileId: string;
    filename: string;
    folderPath: string;
    sizeBytes: number;
  }> {
    const FileSystem = await import('expo-file-system/legacy');
    const url = `${this.baseUrl}/api/google-drive/upload-raw?filename=${encodeURIComponent(filename)}&env=${encodeURIComponent(env)}`;
    const result = await FileSystem.uploadAsync(url, localUri, {
      httpMethod: 'POST',
      uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
      sessionType: FileSystem.FileSystemSessionType.BACKGROUND,
      headers: {
        'Content-Type': 'application/octet-stream',
        'x-gdrive-refresh-token': refreshToken
      }
    });
    const data = JSON.parse(result.body || '{}');
    if (result.status < 200 || result.status >= 300 || !data.success) {
      throw new Error(data.error || `Failed to upload ${filename} to Google Drive (HTTP ${result.status})`);
    }
    return data;
  }

  getGoogleDriveStreamUrl(refreshToken: string, filename: string, env: 'prod' | 'dev'): string {
    return `${this.baseUrl}/api/google-drive/stream/${encodeURIComponent(filename)}?token=${encodeURIComponent(refreshToken)}&env=${encodeURIComponent(env)}`;
  }

  async deleteGoogleDriveVideoForGroup(
    refreshToken: string,
    groupId: string,
    env: 'prod' | 'dev'
  ): Promise<{ success: boolean; deletedCount: number }> {
    const res = await fetch(
      `${this.baseUrl}/api/google-drive/group/${encodeURIComponent(groupId)}?env=${encodeURIComponent(env)}`,
      {
        method: 'DELETE',
        headers: {
          'x-gdrive-refresh-token': refreshToken
        }
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Failed to delete video from Google Drive');
    }
    return data;
  }

  async fetchLiveDayGames(
    date?: string,
    timezone?: string
  ): Promise<
    Array<
      UpcomingGame & {
        status: 'SCHEDULED' | 'LIVE' | 'FINISHED';
        statusDetail: string;
        homeScore: number | null;
        awayScore: number | null;
      }
    >
  > {
    const params = new URLSearchParams();
    if (date) params.append('date', date);
    if (timezone) params.append('timezone', timezone);
    params.append('_ts', String(Date.now()));
    const qs = params.toString();
    const url = `${this.baseUrl}/api/games/live-day${qs ? `?${qs}` : ''}`;
    const res = await fetch(url, {
      headers: { 'Cache-Control': 'no-cache' }
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `Failed to load live day games (${res.status})`);
    }
    const data = await res.json();
    return data.games || [];
  }

  // =========================================================================
  // SERVER VIDEO & AUDIO RESOURCES MANAGEMENT
  // =========================================================================

  async uploadServerResource(
    type: 'video' | 'audio',
    localUri: string,
    filename: string,
    displayName: string
  ): Promise<MediaAsset> {
    const FileSystem = await import('expo-file-system/legacy');
    const qs = new URLSearchParams({
      type,
      filename,
      name: displayName.trim()
    });
    const url = `${this.baseUrl}/api/media/resources?${qs.toString()}`;
    const result = await FileSystem.uploadAsync(url, localUri, {
      httpMethod: 'POST',
      uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
      headers: { 'Content-Type': 'application/octet-stream' }
    });
    const parsed = JSON.parse(result.body || '{}');
    if (result.status < 200 || result.status >= 300 || !parsed.asset) {
      throw new Error(parsed.error || `Failed to upload ${type} resource (HTTP ${result.status})`);
    }
    this.notifyMediaAssetsChanged();
    return parsed.asset;
  }

  async renameServerResource(
    type: 'video' | 'audio',
    filename: string,
    newName: string
  ): Promise<MediaAsset> {
    const res = await fetch(
      `${this.baseUrl}/api/media/resources/${type}/${encodeURIComponent(filename)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newName.trim() })
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.asset) {
      throw new Error(data.error || `Failed to rename ${type} resource`);
    }
    this.notifyMediaAssetsChanged();
    return data.asset;
  }

  async deleteServerResource(
    type: 'video' | 'audio',
    filename: string
  ): Promise<{ success: boolean; deletedFilename: string }> {
    const res = await fetch(
      `${this.baseUrl}/api/media/resources/${type}/${encodeURIComponent(filename)}`,
      {
        method: 'DELETE'
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Failed to delete ${type} resource`);
    }
    this.notifyMediaAssetsChanged();
    return data;
  }

  async saveCustomTeamLogo(
    teamName: string,
    logoUrl: string
  ): Promise<{ success: boolean; teamName: string; logoUrl: string }> {
    const res = await fetch(`${this.baseUrl}/api/media/team-logo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ teamName: teamName.trim(), logoUrl: logoUrl.trim() })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Failed to save custom team logo');
    }
    return data;
  }
}

export const mobileApi = new MobileApiService();
