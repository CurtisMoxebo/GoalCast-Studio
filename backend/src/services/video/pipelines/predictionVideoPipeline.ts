import { videoComposer, VideoComposerResult } from '../videoComposer';
import {
  IVideoPipeline,
  PredictionVideoRenderInput,
  VideoValidationError
} from './videoTypes';

export class PredictionVideoPipeline implements IVideoPipeline<PredictionVideoRenderInput> {
  public readonly type = 'PREDICTION' as const;

  public validate(input: PredictionVideoRenderInput): void {
    if (!Array.isArray(input.games) || input.games.length === 0) {
      throw new VideoValidationError('At least one game is required to generate a prediction video.');
    }
  }

  public async render(input: PredictionVideoRenderInput): Promise<VideoComposerResult> {
    this.validate(input);
    return videoComposer.renderVideo({
      jobId: input.jobId,
      targetDate: input.targetDate,
      games: input.games,
      backgroundVideo: input.backgroundVideo,
      backgroundAudio: input.backgroundAudio,
      voiceActor: input.voiceActor,
      customIntroSpeech: input.customIntroSpeech,
      thumbnailTimestamp: input.thumbnailTimestamp,
      previousWonGroup: input.previousWonGroup,
      onProgress: input.onProgress
    });
  }
}

export const predictionVideoPipeline = new PredictionVideoPipeline();
