import { Effect } from "effect";
import type {
  VoiceCaptureSample,
  VoiceCaptureServiceInterface,
} from "../types";
import { VoiceCaptureBusyError } from "../utils/voice-capture-busy-error";

interface VoiceCaptureOptions {
  sampleIntervalMs: number;
  onSample: (sample: VoiceCaptureSample) => void;
  signal?: AbortSignal;
}

export class VoiceCaptureService implements VoiceCaptureServiceInterface {
  private stream: MediaStream | null = null;
  private audioContext: AudioContext | null = null;
  private recorder: MediaRecorder | null = null;
  private animationFrame: number | null = null;
  private chunks: BlobPart[] = [];
  private starting?: { signal?: AbortSignal };
  hasMicrophoneAccess(): boolean {
    return navigator.mediaDevices?.getUserMedia != null;
  }
  hasRecordingSupport(): boolean {
    return typeof MediaRecorder !== "undefined";
  }
  start(params: VoiceCaptureOptions): Effect.Effect<void, unknown> {
    return Effect.suspend(() => {
      if (params.signal?.aborted) return Effect.fail(params.signal.reason);
      if (
        (this.starting && !this.starting.signal?.aborted) ||
        this.stream != null
      ) {
        return Effect.fail(new VoiceCaptureBusyError());
      }
      const request = { signal: params.signal };
      this.starting = request;
      return Effect.tryPromise({
        try: (waiting) =>
          navigator.mediaDevices
            .getUserMedia({ audio: true })
            .then((stream) => {
              // getUserMedia cannot cancel the prompt. Only its own grant may be released.
              if (
                waiting.aborted ||
                params.signal?.aborted ||
                this.starting !== request
              ) {
                stream.getTracks().forEach((track) => track.stop());
                throw params.signal?.reason ?? waiting.reason;
              }
              this.stream = stream;
              return stream;
            }),
        catch: (error) => error,
      }).pipe(
        Effect.flatMap((stream) =>
          Effect.try({
            try: () => {
              params.signal?.throwIfAborted();
              this.startRecorder(stream, params);
            },
            catch: (error) => error,
          }),
        ),
        Effect.onExit((exit) =>
          Effect.sync(() => {
            if (this.starting !== request) return;
            this.starting = undefined;
            if (exit._tag === "Failure") this.release();
          }),
        ),
      );
    });
  }
  private startRecorder(
    stream: MediaStream,
    params: VoiceCaptureOptions,
  ): void {
    const recorder = new MediaRecorder(stream);
    const audioContext = new AudioContext();
    this.audioContext = audioContext;
    const analyser = audioContext.createAnalyser();
    analyser.fftSize = 64;
    audioContext.createMediaStreamSource(stream).connect(analyser);
    this.recorder = recorder;
    const chunks: BlobPart[] = [];
    this.chunks = chunks;
    const bins = new Uint8Array(analyser.frequencyBinCount);
    const recordingStartedAt = performance.now();
    let lastSampleAt = 0;
    const updateWaveform = (): void => {
      analyser.getByteFrequencyData(bins);
      const now = performance.now();
      if (now - lastSampleAt >= params.sampleIntervalMs) {
        params.onSample({
          amplitude:
            bins.reduce((sum, value) => sum + value, 0) / (bins.length * 255),
          durationMs: now - recordingStartedAt,
        });
        lastSampleAt = now;
      }
      this.animationFrame = requestAnimationFrame(updateWaveform);
    };
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) {
        chunks.push(event.data);
      }
    };
    updateWaveform();
    recorder.start();
  }
  stop(): Effect.Effect<Blob, unknown> {
    return Effect.callback<Blob, unknown>((resume) => {
      const recorder = this.recorder;
      if (recorder == null) {
        resume(Effect.fail(new Error("Audio recording was not initialized.")));
        return;
      }
      if (recorder.state === "inactive") {
        resume(Effect.fail(new Error("Audio recording stopped unexpectedly.")));
        return;
      }
      this.stopWaveform();
      const mimeType = recorder.mimeType || "audio/webm";
      const chunks = this.chunks;
      const listeners = new AbortController();
      const finish = (result: Effect.Effect<Blob, unknown>) => {
        listeners.abort();
        resume(result);
      };
      const { signal } = listeners;
      recorder.addEventListener(
        "stop",
        () => finish(Effect.succeed(new Blob(chunks, { type: mimeType }))),
        { signal },
      );
      recorder.addEventListener(
        "error",
        () => finish(Effect.fail(new Error("Audio recording failed."))),
        { signal },
      );
      try {
        recorder.stop();
      } catch (error) {
        finish(Effect.fail(error));
      }
      return Effect.sync(() => listeners.abort());
    });
  }
  release(): void {
    const recorder = this.recorder;
    if (recorder != null && recorder.state !== "inactive") {
      recorder.stop();
    }
    this.stopWaveform();
    this.stream?.getTracks().forEach((track) => track.stop());
    void this.audioContext?.close();
    this.stream = null;
    this.audioContext = null;
    this.recorder = null;
    this.chunks = [];
  }
  private stopWaveform(): void {
    if (this.animationFrame != null) {
      cancelAnimationFrame(this.animationFrame);
    }
    this.animationFrame = null;
  }
}
