import { ITTSService } from './ttsService.interface';
import { EdgeTTSService } from './edgeTtsService';
import { KokoroTTSService } from './kokoroTtsService';

let ttsInstance: ITTSService | null = null;

export function getTTSService(): ITTSService {
  if (ttsInstance) return ttsInstance;

  const provider = (process.env.TTS_PROVIDER || 'kokoro').toLowerCase().trim();
  if (provider === 'edge') {
    ttsInstance = new EdgeTTSService();
  } else {
    // Default to KokoroTTSService; set TTS_PROVIDER=edge to use node-edge-tts
    ttsInstance = new KokoroTTSService();
  }
  return ttsInstance;
}
