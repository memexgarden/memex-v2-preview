export interface VoiceCaptureSample {
  amplitude: number;
  durationMs: number;
}

export interface VoiceCaptureServiceInterface {
  hasMicrophoneAccess(): boolean;
  hasRecordingSupport(): boolean;
  start(params: {
    sampleIntervalMs: number;
    onSample: (sample: VoiceCaptureSample) => void;
    signal?: AbortSignal;
  }): Promise<void>;
  stop(): Promise<Blob>;
  release(): void;
}
