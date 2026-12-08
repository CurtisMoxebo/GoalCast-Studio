import { OverlayGameData } from '../overlayGenerator';
import { VideoComposerResult } from '../videoComposer';
import { EvaluatedStatus } from '../../predictions/scoreEvaluator';

/**
 * Supported video types in GoalCast Studio.
 * To add a new video type, extend this union (or register a custom string key),
 * implement IVideoPipeline<TInput>, and register it in videoPipelineRegistry.
 */
export type VideoType = 'PREDICTION' | 'RECAP' | 'CORRECT_SCORE' | 'SIMULATION';

export class VideoValidationError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'VideoValidationError';
    this.statusCode = statusCode;
  }
}

export interface BaseVideoRenderInput {
  type: VideoType;
  jobId: string;
  targetDate: string;
  backgroundVideo?: string;
  backgroundAudio?: string;
  voiceActor?: string;
  customIntroSpeech?: string;
  thumbnailTimestamp?: number;
  onProgress?: (percent: number, step: string) => void;
}

export interface PredictionVideoRenderInput extends BaseVideoRenderInput {
  type: 'PREDICTION';
  games: OverlayGameData[];
  previousWonGroup?: {
    games: OverlayGameData[];
  };
}

export interface RecapGameItem extends OverlayGameData {
  homeScore: number | null;
  awayScore: number | null;
  evaluatedStatus?: EvaluatedStatus;
}

export interface RecapVideoRenderInput extends BaseVideoRenderInput {
  type: 'RECAP';
  groupId: string;
  games: RecapGameItem[];
}

export interface CorrectScoreGameItem extends OverlayGameData {
  predictedHomeScore: number;
  predictedAwayScore: number;
  reason?: string;
}

export interface CorrectScoreVideoRenderInput extends BaseVideoRenderInput {
  type: 'CORRECT_SCORE';
  games: CorrectScoreGameItem[];
}

export interface SimulationVideoRenderInput extends BaseVideoRenderInput {
  type: 'SIMULATION';
  homeTeam: string;
  awayTeam: string;
  homeTeamLogo?: string;
  awayTeamLogo?: string;
  homeTeamColor?: string;
  awayTeamColor?: string;
  competition: string;
  competitionLogo?: string;
  durationSeconds?: number;
  seed?: number;
}

export type VideoRenderRequest =
  | PredictionVideoRenderInput
  | RecapVideoRenderInput
  | CorrectScoreVideoRenderInput
  | SimulationVideoRenderInput;

/**
 * Contract that every video type pipeline must implement.
 */
export interface IVideoPipeline<TInput extends BaseVideoRenderInput = BaseVideoRenderInput> {
  readonly type: TInput['type'];
  validate(input: TInput): void;
  render(input: TInput): Promise<VideoComposerResult>;
}
