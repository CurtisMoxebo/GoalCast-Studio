import fs from 'fs';
import path from 'path';
import ffmpeg from 'fluent-ffmpeg';
import { EdgeTTS } from 'node-edge-tts';
import { ITTSService, GenerateSpeechOptions, VoiceOption } from './ttsService.interface';
import { KokoroTTSService } from './kokoroTtsService';
import { DEFAULT_TTS_SPEED, DEFAULT_VOICE_ACTOR } from '../../constants/videoDefaults';

export const EDGE_AVAILABLE_VOICES: VoiceOption[] = [
  // 3 Male Voices
  {
    id: 'andrew',
    name: 'Andrew',
    gender: 'male',
    accent: 'American',
    description: 'Warm, confident & natural sports narrator'
  },
  {
    id: 'brian',
    name: 'Brian',
    gender: 'male',
    accent: 'American',
    description: 'Deep, crisp & energetic studio anchor'
  },
  {
    id: 'ryan',
    name: 'Ryan',
    gender: 'male',
    accent: 'British',
    description: 'Sharp, authentic football broadcast voice'
  },
  // 3 Female Voices
  {
    id: 'ava',
    name: 'Ava',
    gender: 'female',
    accent: 'American',
    description: 'Expressive, clear & engaging modern voice'
  },
  {
    id: 'emma',
    name: 'Emma',
    gender: 'female',
    accent: 'American',
    description: 'Smooth, lively & conversational presenter'
  },
  {
    id: 'sonia',
    name: 'Sonia',
    gender: 'female',
    accent: 'British',
    description: 'Polished, crisp British studio host'
  }
];

interface EdgeVoiceProfile {
  voice: string;
  lang: string;
}

const EDGE_VOICE_MAP: Record<string, EdgeVoiceProfile> = {
  // Primary 6 Edge Neural voices (3 Male, 3 Female)
  andrew: { voice: 'en-US-AndrewNeural', lang: 'en-US' },
  brian: { voice: 'en-US-BrianNeural', lang: 'en-US' },
  ryan: { voice: 'en-GB-RyanNeural', lang: 'en-GB' },
  ava: { voice: 'en-US-AvaNeural', lang: 'en-US' },
  emma: { voice: 'en-US-EmmaNeural', lang: 'en-US' },
  sonia: { voice: 'en-GB-SoniaNeural', lang: 'en-GB' },

  // Seamless backward-compatible aliases for legacy Kokoro voice IDs
  hearth: { voice: 'en-US-AvaNeural', lang: 'en-US' },
  alloy: { voice: 'en-US-EmmaNeural', lang: 'en-US' },
  jessica: { voice: 'en-GB-SoniaNeural', lang: 'en-GB' },
  adam: { voice: 'en-US-AndrewNeural', lang: 'en-US' },
  liam: { voice: 'en-GB-RyanNeural', lang: 'en-GB' }
};

export function formatEdgeRate(speed: number): string {
  const safeSpeed = Number.isFinite(speed) && speed > 0 ? speed : DEFAULT_TTS_SPEED;
  const pct = Math.round((safeSpeed - 1) * 100);
  return pct >= 0 ? `+${pct}%` : `${pct}%`;
}

export class EdgeTTSService implements ITTSService {
  readonly providerName = 'node-edge-tts';
  private fallbackKokoro: KokoroTTSService | null = null;

  getAvailableVoices(): VoiceOption[] {
    return EDGE_AVAILABLE_VOICES;
  }

  private resolveVoiceProfile(voiceId?: string): EdgeVoiceProfile {
    const key = (voiceId || DEFAULT_VOICE_ACTOR).toLowerCase().trim();
    if (EDGE_VOICE_MAP[key]) {
      return EDGE_VOICE_MAP[key];
    }
    // Allow direct Microsoft Neural voice names if passed explicitly (e.g. "en-US-GuyNeural")
    if (voiceId && voiceId.includes('Neural')) {
      const lang = voiceId.split('-').slice(0, 2).join('-') || 'en-US';
      return { voice: voiceId, lang };
    }
    return EDGE_VOICE_MAP[DEFAULT_VOICE_ACTOR] || EDGE_VOICE_MAP.andrew;
  }

  private convertToWav(inputPath: string, outputWavPath: string): Promise<void> {
    return new Promise((resolve, reject) => {
      ffmpeg(inputPath)
        .audioChannels(1)
        .audioFrequency(24000)
        .audioCodec('pcm_s16le')
        .format('wav')
        .output(outputWavPath)
        .on('end', () => resolve())
        .on('error', (err) => reject(err))
        .run();
    });
  }

  private probeDurationSeconds(filePath: string): Promise<number> {
    return new Promise((resolve) => {
      ffmpeg.ffprobe(filePath, (err, metadata) => {
        if (!err && metadata?.format?.duration && Number.isFinite(metadata.format.duration)) {
          resolve(metadata.format.duration);
          return;
        }
        // Fallback estimation from PCM WAV file size (24kHz, 16-bit mono = 48000 bytes/sec)
        try {
          const size = fs.statSync(filePath).size;
          resolve(Math.max(0.5, (size - 44) / 48000));
        } catch {
          resolve(2.0);
        }
      });
    });
  }

  private getFallbackKokoro(): KokoroTTSService {
    if (!this.fallbackKokoro) {
      this.fallbackKokoro = new KokoroTTSService();
    }
    return this.fallbackKokoro;
  }

  async generateSpeech(
    text: string,
    options: GenerateSpeechOptions
  ): Promise<{ durationSeconds: number; filePath: string }> {
    const profile = this.resolveVoiceProfile(options.voice);
    const baseSpeed = options.speed ?? DEFAULT_TTS_SPEED;
    const isExcited = options.mood === 'excited';
    const effectiveSpeed = isExcited ? baseSpeed * 1.06 : baseSpeed;
    const rate = formatEdgeRate(effectiveSpeed);
    const pitch = isExcited ? '+7Hz' : '+0Hz';
    const volume = isExcited ? '+10%' : '+0%';
    const outPath = options.outputFilePath;

    const dir = path.dirname(outPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    const wantsWav = outPath.toLowerCase().endsWith('.wav');
    const maxAttempts = 3;
    let lastError: any = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const tempMp3Path = wantsWav
        ? `${outPath.slice(0, -4)}.edge_tmp_${Date.now()}_${attempt}.mp3`
        : outPath;

      try {
        const tts = new EdgeTTS({
          voice: profile.voice,
          lang: profile.lang,
          outputFormat: 'audio-24khz-48kbitrate-mono-mp3',
          rate,
          pitch,
          volume,
          timeout: 20000
        });

        await tts.ttsPromise(text, tempMp3Path);

        if (!fs.existsSync(tempMp3Path) || fs.statSync(tempMp3Path).size === 0) {
          throw new Error('Edge TTS produced an empty audio file');
        }

        if (wantsWav) {
          await this.convertToWav(tempMp3Path, outPath);
          fs.unlinkSync(tempMp3Path);
        }

        const durationSeconds = await this.probeDurationSeconds(outPath);
        return { durationSeconds, filePath: outPath };
      } catch (err: any) {
        lastError = err;
        if (wantsWav && fs.existsSync(tempMp3Path)) {
          try {
            fs.unlinkSync(tempMp3Path);
          } catch {}
        }

        if (attempt < maxAttempts) {
          const delayMs = attempt * 500;
          console.warn(
            `[EdgeTTSService] ⚠️ Attempt ${attempt}/${maxAttempts} failed (${err?.message || err}); retrying in ${delayMs}ms...`
          );
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
      }
    }

    console.warn(
      `[EdgeTTSService] ❌ All ${maxAttempts} Edge TTS attempts failed (${lastError?.message || lastError}); falling back to KokoroTTSService...`
    );
    return this.getFallbackKokoro().generateSpeech(text, options);
  }
}
