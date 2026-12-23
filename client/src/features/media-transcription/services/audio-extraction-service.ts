import { Effect } from "effect";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { VideoMetadata } from "@app/common/features/media-transcription/types";
import { extractTwitterVideoMediaEntries } from "@app/common/features/core/utils/social-media/twitter-media";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import type { UIServicesDeps } from "@/features/core/live/services/content-script/types";

import type { AudioExtractionServiceInterface } from "./types";

export class AudioExtractionService implements AudioExtractionServiceInterface {
  constructor(
    private readonly deps: Pick<UIServicesDeps, "bgModules"> & {
      logger: LoggerServiceInterface;
    },
  ) {}

  /**
   * Returns a media URL the server can fetch and transcribe, or null when the
   * video only has a page-local `blob:` source.
   */
  async getServerTranscriptionUrl(
    videoElement: HTMLVideoElement,
    metadata?: VideoMetadata,
    options?: { signal?: AbortSignal },
  ): Promise<string | null> {
    // Twitter plays videos from MSE `blob:` URLs; the tweet carries the MP4 URL.
    if (metadata?.host_content_type === "twitter-tweet") {
      const tweetVideoUrl = await runRpcRead(
        this.readTweetVideoUrl(metadata),
        options?.signal ?? new AbortController().signal,
      );
      if (tweetVideoUrl) {
        return tweetVideoUrl;
      }
    }

    const url = videoElement.currentSrc || videoElement.src;
    return url && !url.startsWith("blob:") ? url : null;
  }

  private readTweetVideoUrl(
    metadata: VideoMetadata,
  ): Effect.Effect<string | undefined> {
    return Effect.gen({ self: this }, function* () {
      const tweetId = yield* Effect.try({
        try: () => metadata.host_content_id.split(":").pop(),
        catch: (error) => error,
      });
      if (!tweetId) return undefined;
      const tweet = yield* Effect.tryPromise({
        try: (signal) =>
          this.deps.bgModules.twitter.fetchTweetById(tweetId, { signal }),
        catch: (error) => error,
      });
      if (!tweet) return undefined;
      return yield* Effect.try({
        try: () => extractTwitterVideoMediaEntries(tweet)[0]?.original_url,
        catch: (error) => error,
      });
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          this.deps.logger.warn("Failed to fetch Twitter video URL", {
            error,
          });
          return undefined;
        }),
      ),
    );
  }

  /**
   * Decodes a page-local `blob:` video source to WAV. Only for sources the
   * server cannot fetch; remote URLs go through getServerTranscriptionUrl.
   */
  extractAudioFromVideo(
    videoElement: HTMLVideoElement,
    options?: { signal?: AbortSignal },
  ): Effect.Effect<{ audioBlob: Blob; duration: number }, unknown> {
    const owner = options?.signal;
    const extract = Effect.gen({ self: this }, function* () {
      if (owner?.aborted) return yield* Effect.fail(owner.reason);
      const hasPermission = yield* Effect.tryPromise({
        try: () => this.deps.bgModules.permissions.hasFullPageAccess(),
        catch: (error) => error,
      });
      if (owner?.aborted) return yield* Effect.fail(owner.reason);
      if (!hasPermission) {
        yield* Effect.tryPromise({
          try: () =>
            this.deps.bgModules.webExtension.openOptionsPage({
              queryParameters: { request_permissions: "video-transcription" },
            }),
          catch: (error) => error,
        });
        return yield* Effect.fail(
          new Error(
            "Memex needs permission to access websites to transcribe videos. A new tab has been opened to grant this permission.",
          ),
        );
      }

      const url = videoElement.currentSrc || videoElement.src;
      if (!url) return yield* Effect.fail(new Error("No video source found"));
      if (!url.startsWith("blob:")) {
        return yield* Effect.fail(
          new Error("Only blob: video sources are extracted in the browser"),
        );
      }

      const scope = yield* Effect.abortSignal;
      const signal = owner ? combineSignals(owner, scope) : scope;
      return yield* this.extractBlob(url, signal).pipe(
        Effect.mapError((error) =>
          signal.aborted
            ? signal.reason
            : new Error(
                `Audio extraction failed: ${error instanceof Error ? error.message : "Unknown error"}`,
                { cause: error },
              ),
        ),
      );
    }).pipe(Effect.scoped);
    if (!owner) return extract;
    // The platform cannot interrupt decoding or rendering. Stop waiting and
    // release those resources even when the caller supplies only a signal.
    return Effect.raceFirst(
      extract,
      Effect.callback<never, unknown>((resume) => {
        const abort = () => resume(Effect.fail(owner.reason));
        if (owner.aborted) return abort();
        owner.addEventListener("abort", abort, { once: true });
        return Effect.sync(() => owner.removeEventListener("abort", abort));
      }),
    );
  }

  private extractBlob(url: string, signal: AbortSignal) {
    return Effect.gen({ self: this }, function* () {
      const response = yield* Effect.tryPromise({
        try: () => fetch(url, { signal }),
        catch: (error) => error,
      });
      if (signal.aborted) return yield* Effect.fail(signal.reason);
      if (!response.ok) {
        return yield* Effect.fail(
          new Error(
            `Failed to fetch URL in content script: ${response.statusText}`,
          ),
        );
      }
      const bytes = yield* Effect.tryPromise({
        try: () => response.arrayBuffer(),
        catch: (error) => error,
      });
      if (signal.aborted) return yield* Effect.fail(signal.reason);
      const audio = yield* Effect.acquireUseRelease(
        Effect.try({ try: () => new AudioContext(), catch: (error) => error }),
        (context) =>
          Effect.tryPromise({
            try: () => context.decodeAudioData(bytes),
            catch: (error) => error,
          }),
        (context) =>
          Effect.tryPromise({
            try: () => context.close(),
            catch: (error) => error,
          }).pipe(
            Effect.tapError((error) =>
              Effect.sync(() => {
                if (signal.aborted)
                  this.deps.logger.warn(
                    "Failed to close cancelled audio decoder",
                    { error },
                  );
              }),
            ),
          ),
      );
      if (signal.aborted) return yield* Effect.fail(signal.reason);
      const sampleRate = 16000;
      const offline = yield* Effect.try({
        try: () =>
          new OfflineAudioContext(1, audio.duration * sampleRate, sampleRate),
        catch: (error) => error,
      });
      const rendered = yield* Effect.acquireUseRelease(
        Effect.try({
          try: () => offline.createBufferSource(),
          catch: (error) => error,
        }),
        (source) =>
          Effect.tryPromise({
            try: () => {
              source.buffer = audio;
              source.connect(offline.destination);
              source.start();
              return offline.startRendering();
            },
            catch: (error) => error,
          }),
        (source) =>
          Effect.try({
            try: () => source.disconnect(),
            catch: (error) => error,
          }),
      );
      if (signal.aborted) return yield* Effect.fail(signal.reason);
      return yield* Effect.try({
        try: () => ({
          audioBlob: this.audioBufferToWav(rendered),
          duration: audio.duration,
        }),
        catch: (error) => error,
      });
    });
  }

  private audioBufferToWav(buffer: AudioBuffer): Blob {
    const numChannels = buffer.numberOfChannels;
    const sampleRate = buffer.sampleRate;
    const format = 1; // PCM
    const bitDepth = 16;

    const bytesPerSample = bitDepth / 8;
    const blockAlign = numChannels * bytesPerSample;

    const dataLength = buffer.length * blockAlign;
    const headerLength = 44;
    const totalLength = headerLength + dataLength;

    const arrayBuffer = new ArrayBuffer(totalLength);
    const view = new DataView(arrayBuffer);

    const writeString = (view: DataView, offset: number, string: string) => {
      for (let i = 0; i < string.length; i++) {
        view.setUint8(offset + i, string.charCodeAt(i));
      }
    };

    writeString(view, 0, "RIFF");
    /* file length */
    view.setUint32(4, totalLength - 8, true);
    /* RIFF type */
    writeString(view, 8, "WAVE");
    /* format chunk identifier */
    writeString(view, 12, "fmt ");
    /* format chunk length */
    view.setUint32(16, 16, true);
    /* sample format (raw) */
    view.setUint16(20, format, true);
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    /* byte rate (sample rate * block align) */
    view.setUint32(28, sampleRate * blockAlign, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, bitDepth, true);
    /* data chunk identifier */
    writeString(view, 36, "data");
    view.setUint32(40, dataLength, true);

    // Write PCM samples
    const channelData = buffer.getChannelData(0);
    let offset = 44;
    for (let i = 0; i < channelData.length; i++) {
      const sample = Math.max(-1, Math.min(1, channelData[i]));
      view.setInt16(
        offset,
        sample < 0 ? sample * 0x8000 : sample * 0x7fff,
        true,
      );
      offset += 2;
    }

    return new Blob([arrayBuffer], { type: "audio/wav" });
  }
}
