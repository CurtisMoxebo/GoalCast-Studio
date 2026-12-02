export type TTSVoice = 'andrew' | 'brian' | 'ryan' | 'ava' | 'emma' | 'sonia' | string;

export interface VoiceOption {
  id: TTSVoice;
  name: string;
  gender: 'female' | 'male';
  accent?: string;
  description?: string;
}

export type TTSMood = 'normal' | 'excited';

export interface GenerateSpeechOptions {
  voice?: TTSVoice;
  speed?: number;
  mood?: TTSMood;
  outputFilePath: string; // destination .wav or .mp3
}

export interface ITTSService {
  readonly providerName: string;
  getAvailableVoices(): VoiceOption[];
  generateSpeech(text: string, options: GenerateSpeechOptions): Promise<{ durationSeconds: number; filePath: string }>;
}
