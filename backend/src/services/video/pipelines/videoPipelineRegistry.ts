import { VideoComposerResult } from '../videoComposer';
import { predictionVideoPipeline } from './predictionVideoPipeline';
import { recapVideoPipeline } from './recapVideoPipeline';
import { correctScoreVideoPipeline } from './correctScoreVideoPipeline';
import { simulationVideoPipeline } from './simulationVideoPipeline';
import {
  BaseVideoRenderInput,
  IVideoPipeline,
  VideoRenderRequest,
  VideoType,
  VideoValidationError
} from './videoTypes';

/**
 * Central extensible registry for all GoalCast video types.
 * Adding a new video type only requires implementing IVideoPipeline and registering it here.
 */
export class VideoPipelineRegistry {
  private readonly pipelines = new Map<string, IVideoPipeline<any>>();

  constructor() {
    this.register(predictionVideoPipeline);
    this.register(recapVideoPipeline);
    this.register(correctScoreVideoPipeline);
    this.register(simulationVideoPipeline);
  }

  public register<TInput extends BaseVideoRenderInput>(pipeline: IVideoPipeline<TInput>): void {
    this.pipelines.set(pipeline.type, pipeline);
  }

  public get<TInput extends BaseVideoRenderInput = BaseVideoRenderInput>(
    type: VideoType | string
  ): IVideoPipeline<TInput> {
    const pipeline = this.pipelines.get(type);
    if (!pipeline) {
      throw new VideoValidationError(
        `Unsupported video type "${type}". Registered types: ${this.listTypes().join(', ')}.`,
        400
      );
    }
    return pipeline;
  }

  public listTypes(): string[] {
    return Array.from(this.pipelines.keys());
  }

  public validate(request: VideoRenderRequest): void {
    const pipeline = this.get(request.type);
    pipeline.validate(request);
  }

  public async render(request: VideoRenderRequest): Promise<VideoComposerResult> {
    const pipeline = this.get(request.type);
    pipeline.validate(request);
    return pipeline.render(request);
  }
}

export const videoPipelineRegistry = new VideoPipelineRegistry();
