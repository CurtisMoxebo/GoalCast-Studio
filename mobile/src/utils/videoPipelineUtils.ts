export type VideoPipelineStageStatus = 'PENDING' | 'IN_PROGRESS' | 'COMPLETED';

export interface VideoPipelineStage {
  id: string;
  title: string;
  description: string;
  icon: string;
  minPercent: number;
  status: VideoPipelineStageStatus;
  detailText: string;
}

const PIPELINE_DEFINITIONS: Array<{
  id: string;
  title: string;
  description: string;
  icon: string;
  minPercent: number;
}> = [
  {
    id: 'workspace',
    title: 'Preparing Workspace',
    description: 'Initializing render workspace & media assets',
    icon: 'construct-outline',
    minPercent: 0
  },
  {
    id: 'voice',
    title: 'Synthesizing Voiceover',
    description: 'Generating AI voice narration for intro & picks',
    icon: 'mic-outline',
    minPercent: 15
  },
  {
    id: 'graphics',
    title: 'Rendering Match Cards',
    description: 'Drawing high-resolution team cards & timeline',
    icon: 'images-outline',
    minPercent: 45
  },
  {
    id: 'subtitles',
    title: 'Syncing Subtitles',
    description: 'Building synchronized karaoke captions',
    icon: 'text-outline',
    minPercent: 65
  },
  {
    id: 'audio',
    title: 'Mixing Audio & SFX',
    description: 'Blending voiceover, sound effects & music track',
    icon: 'musical-notes-outline',
    minPercent: 70
  },
  {
    id: 'encoding',
    title: 'Encoding 9:16 Video',
    description: 'Rendering final vertical reel with FFmpeg',
    icon: 'film-outline',
    minPercent: 85
  },
  {
    id: 'download',
    title: 'Saving to Device',
    description: 'Downloading finished video for preview',
    icon: 'cloud-download-outline',
    minPercent: 100
  }
];

/**
 * Maps live backend video-rendering progress (0..100%) and device-download state
 * into a progressive multi-stage pipeline with COMPLETED / IN_PROGRESS / PENDING states.
 */
export function computeVideoPipelineStages(
  percent: number,
  isDownloadingToDevice: boolean,
  liveMessage: string
): VideoPipelineStage[] {
  const clamped = Math.max(0, Math.min(100, percent));

  // Determine the index of the single currently active stage
  let activeIndex = 0;
  if (isDownloadingToDevice || clamped >= 100) {
    activeIndex = PIPELINE_DEFINITIONS.length - 1;
  } else {
    for (let i = PIPELINE_DEFINITIONS.length - 2; i >= 0; i--) {
      if (clamped >= PIPELINE_DEFINITIONS[i].minPercent) {
        activeIndex = i;
        break;
      }
    }
  }

  return PIPELINE_DEFINITIONS.map((stage, index) => {
    let status: VideoPipelineStageStatus = 'PENDING';
    let detailText = stage.description;

    if (index < activeIndex) {
      status = 'COMPLETED';
      detailText = 'Completed';
    } else if (index === activeIndex) {
      status = 'IN_PROGRESS';
      detailText = liveMessage?.trim() || stage.description;
    }

    return {
      ...stage,
      status,
      detailText
    };
  });
}
