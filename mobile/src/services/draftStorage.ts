import { PredictionSelection } from '../types';
import { formatDateToISO } from '../utils/dateUtils';

export interface PersistedCustomMedia {
  uri: string;
  name: string;
  uploadedToken?: string;
}

export interface PersistedVideoSettings {
  backgroundVideo: string;
  backgroundAudio: string;
  voiceActor: string;
  customIntroSpeech: string;
  thumbnailTimestamp: number;
  description: string;
  descriptionTargetDate?: string;
  isScheduled: boolean;
  scheduledDateIso?: string;
  customVideo?: PersistedCustomMedia | null;
  customAudio?: PersistedCustomMedia | null;
}

export interface PersistedDraftState {
  selectedDate?: string | null;
  gameSelections: Record<string, PredictionSelection[]>;
  selectionOrder: string[];
  gameReasons: Record<string, string>;
  gameDates?: Record<string, string>; // gameId -> YYYY-MM-DD (date only)
  videoSettings?: PersistedVideoSettings | null;
  updatedAt: string;
}

/**
 * Extracts a YYYY-MM-DD date string (date only, ignoring time) from either
 * a plain YYYY-MM-DD string or an ISO timestamp string.
 */
export function extractDateOnly(dateOrIso?: string | null): string | null {
  if (!dateOrIso || typeof dateOrIso !== 'string') return null;
  const trimmed = dateOrIso.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  const parsed = new Date(trimmed);
  if (!isNaN(parsed.getTime())) {
    return formatDateToISO(parsed);
  }
  const prefixMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  return prefixMatch ? prefixMatch[1] : null;
}

/**
 * Filters a loaded draft so game predictions and reasons are NEVER loaded
 * if the game's date (date-only, ignoring time) is <= today's date.
 */
export function filterDraftByFutureGameDate(
  draft: PersistedDraftState,
  todayDateStr: string = formatDateToISO(new Date())
): PersistedDraftState {
  const normalizedToday = extractDateOnly(todayDateStr) || formatDateToISO(new Date());
  const draftSelectedDate = extractDateOnly(draft.selectedDate);
  const validSelectedDate =
    draftSelectedDate && draftSelectedDate > normalizedToday ? draftSelectedDate : null;

  const filteredSelections: Record<string, PredictionSelection[]> = {};
  const filteredReasons: Record<string, string> = {};
  const filteredDates: Record<string, string> = {};

  const allGameIds = new Set<string>([
    ...Object.keys(draft.gameSelections || {}),
    ...Object.keys(draft.gameReasons || {}),
    ...(draft.selectionOrder || [])
  ]);

  const keptGameIds = new Set<string>();

  for (const gameId of allGameIds) {
    const rawDate = draft.gameDates?.[gameId] || draft.selectedDate;
    const gameDate = extractDateOnly(rawDate);

    // Only load predictions & reasons if game date is strictly greater than today (date-only)
    if (gameDate && gameDate > normalizedToday) {
      keptGameIds.add(gameId);
      filteredDates[gameId] = gameDate;
      if (draft.gameSelections?.[gameId]?.length) {
        filteredSelections[gameId] = draft.gameSelections[gameId];
      }
      if (draft.gameReasons?.[gameId]) {
        filteredReasons[gameId] = draft.gameReasons[gameId];
      }
    }
  }

  const filteredOrder = (draft.selectionOrder || []).filter(
    (id) => keptGameIds.has(id) && (filteredSelections[id]?.length || 0) > 0
  );

  return {
    ...draft,
    selectedDate: validSelectedDate,
    gameSelections: filteredSelections,
    selectionOrder: filteredOrder,
    gameReasons: filteredReasons,
    gameDates: filteredDates
  };
}

export interface DraftStorageAdapter {
  read(): Promise<string | null>;
  write(content: string): Promise<void>;
  remove(): Promise<void>;
}

const DRAFT_FILENAME = 'goalcast_draft_state.json';

class ExpoFileSystemDraftAdapter implements DraftStorageAdapter {
  private async getFsAndPath(): Promise<{
    fs: typeof import('expo-file-system/legacy');
    filePath: string;
  } | null> {
    try {
      const fs = await import('expo-file-system/legacy');
      if (!fs.documentDirectory) return null;
      return { fs, filePath: `${fs.documentDirectory}${DRAFT_FILENAME}` };
    } catch {
      return null;
    }
  }

  async read(): Promise<string | null> {
    const resolved = await this.getFsAndPath();
    if (!resolved) return null;
    const info = await resolved.fs.getInfoAsync(resolved.filePath);
    if (!info.exists) return null;
    return resolved.fs.readAsStringAsync(resolved.filePath);
  }

  async write(content: string): Promise<void> {
    const resolved = await this.getFsAndPath();
    if (!resolved) return;
    await resolved.fs.writeAsStringAsync(resolved.filePath, content);
  }

  async remove(): Promise<void> {
    const resolved = await this.getFsAndPath();
    if (!resolved) return;
    const info = await resolved.fs.getInfoAsync(resolved.filePath);
    if (info.exists) {
      await resolved.fs.deleteAsync(resolved.filePath, { idempotent: true });
    }
  }
}

export class DraftStorageService {
  private adapter: DraftStorageAdapter;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(adapter: DraftStorageAdapter = new ExpoFileSystemDraftAdapter()) {
    this.adapter = adapter;
  }

  async loadDraft(): Promise<PersistedDraftState | null> {
    try {
      const raw = await this.adapter.read();
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;

      return {
        selectedDate: typeof parsed.selectedDate === 'string' ? parsed.selectedDate : null,
        gameSelections:
          parsed.gameSelections && typeof parsed.gameSelections === 'object'
            ? parsed.gameSelections
            : {},
        selectionOrder: Array.isArray(parsed.selectionOrder)
          ? parsed.selectionOrder.filter((id: any) => typeof id === 'string')
          : [],
        gameReasons:
          parsed.gameReasons && typeof parsed.gameReasons === 'object'
            ? parsed.gameReasons
            : {},
        gameDates:
          parsed.gameDates && typeof parsed.gameDates === 'object'
            ? parsed.gameDates
            : {},
        videoSettings:
          parsed.videoSettings && typeof parsed.videoSettings === 'object'
            ? parsed.videoSettings
            : null,
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString()
      };
    } catch (err) {
      console.warn('[DraftStorage] Failed to load persisted draft:', err);
      return null;
    }
  }

  async saveDraft(draft: Omit<PersistedDraftState, 'updatedAt'>): Promise<void> {
    const payload: PersistedDraftState = {
      ...draft,
      updatedAt: new Date().toISOString()
    };
    const serialized = JSON.stringify(payload);

    // Serialize disk writes so rapid edits never race or corrupt the file
    this.writeQueue = this.writeQueue
      .catch(() => {})
      .then(async () => {
        try {
          await this.adapter.write(serialized);
        } catch (err) {
          console.warn('[DraftStorage] Failed to save persisted draft:', err);
        }
      });

    return this.writeQueue;
  }

  async clearDraft(): Promise<void> {
    this.writeQueue = this.writeQueue
      .catch(() => {})
      .then(async () => {
        try {
          await this.adapter.remove();
        } catch (err) {
          console.warn('[DraftStorage] Failed to clear persisted draft:', err);
        }
      });

    return this.writeQueue;
  }
}

export const draftStorage = new DraftStorageService();
