import { API_BASE_URL } from '../constants/config';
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

  constructor(baseUrl = API_BASE_URL) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
  }

  getBaseUrl(): string {
    return this.baseUrl;
  }

  setBaseUrl(url: string): void {
    if (url && typeof url === 'string') {
      this.baseUrl = url.trim().replace(/\/$/, '');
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
}

export const mobileApi = new MobileApiService();
