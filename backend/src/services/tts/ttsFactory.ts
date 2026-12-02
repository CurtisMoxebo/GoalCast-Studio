import { ITTSService } from './ttsService.interface';
import { EdgeTTSService } from './edgeTtsService';
import { KokoroTTSService } from './kokoroTtsService';

let ttsInstance: ITTSService | null = null;

export function getTTSService(): ITTSService {
  if (ttsInstance) return ttsInstance;

  const provider = (process.env.TTS_PROVIDER || 'edge').toLowerCase().trim();
  if (provider === 'kokoro') {
    ttsInstance = new KokoroTTSService();
  } else {
    // Default to EdgeTTSService (node-edge-tts) with automatic Kokoro fallback on error
    ttsInstance = new EdgeTTSService();
  }
  return ttsInstance;
}
