// @vitest-environment happy-dom
import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import type { VideoMetadata } from "@app/common/features/media-transcription/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import { TestPermissionsService } from "@/features/permissions/services/test-service";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { AudioExtractionService } from "./audio-extraction-service";

function setup() {
  const transport = new DirectRpcTransport();
  const permissions = new TestPermissionsService();
  const logger = new MemoryLoggerService();
  const unregister = createRpcServer(transport, {
    permissions: {
      events: new EventEmitter<unknown>(),
      remoteInterface: {
        hasFullPageAccess: () => permissions.hasFullPageAccess(),
      },
    },
  });
  const service = new AudioExtractionService({
    bgModules: createRpcClient<BackgroundModuleRemoteInterfaces>(transport),
    logger,
  });
  vi.stubGlobal("fetch", async () => new Response(new Blob()));
  onTestFinished(() => {
    unregister();
    transport.destroy();
    vi.unstubAllGlobals();
  });
  const owner = new AbortController();
  const video = document.createElement("video");
  video.src = "blob:" + document.URL;
  return { service, video, owner, logger };
}

it("closes the decoder on cancellation before the platform returns audio", async () => {
  const { service, video, owner } = setup();
  const decoding = Promise.withResolvers<void>();
  const decoded = Promise.withResolvers<AudioBuffer>();
  const close = vi.fn(async () => {});
  vi.stubGlobal(
    "AudioContext",
    class {
      close = close;
      decodeAudioData() {
        decoding.resolve();
        return decoded.promise;
      }
    },
  );
  const read = service.extractAudioFromVideo(video, { signal: owner.signal });
  const audio = Effect.runPromise(read);

  await decoding.promise;
  owner.abort();
  await expect(audio).rejects.toBe(owner.signal.reason);
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce(), {
    timeout: 300,
  });
  decoded.reject(new DOMException("Aborted", "AbortError"));

  expect(close).toHaveBeenCalledOnce();
});

it("disconnects the render source when the owner stops waiting", async () => {
  const { service, video, owner } = setup();
  const rendering = Promise.withResolvers<void>();
  const rendered = Promise.withResolvers<AudioBuffer>();
  const disconnect = vi.fn();
  const close = vi.fn(async () => {});
  vi.stubGlobal(
    "AudioContext",
    class {
      close = close;
      async decodeAudioData() {
        return { duration: video.duration };
      }
    },
  );
  vi.stubGlobal(
    "OfflineAudioContext",
    class {
      createBufferSource() {
        return { connect: vi.fn(), start: vi.fn(), disconnect };
      }
      startRendering() {
        rendering.resolve();
        return rendered.promise;
      }
    },
  );
  const read = service.extractAudioFromVideo(video);
  const result = Effect.runPromiseExit(read, { signal: owner.signal });
  await rendering.promise;
  expect(close).toHaveBeenCalledOnce();
  owner.abort();
  expect((await result)._tag).toBe("Failure");
  expect(disconnect).toHaveBeenCalledOnce();
  rendered.reject(owner.signal.reason);
  await Promise.resolve();
  expect(disconnect).toHaveBeenCalledOnce();
});

it("preserves the decoder failure as the cause and closes once", async () => {
  const { service, video } = setup();
  const failure = new DOMException("Decoding failed", "EncodingError");
  const close = vi.fn(async () => {});
  vi.stubGlobal(
    "AudioContext",
    class {
      close = close;
      async decodeAudioData() {
        throw failure;
      }
    },
  );
  const error = await Effect.runPromise(
    Effect.flip(service.extractAudioFromVideo(video)),
  );
  expect(error).toBeInstanceOf(Error);
  if (error instanceof Error) expect(error.cause).toBe(failure);
  expect(close).toHaveBeenCalledOnce();
});

it("uses the page's video source when the video has no post ID", async () => {
  const { service, video, logger } = setup();
  video.src = "https://video.twimg.com/ext_tw_video/clip.mp4";
  const metadata = { host_content_type: "twitter-tweet" } as VideoMetadata;

  await expect(
    Effect.runPromise(service.getServerTranscriptionUrl(video, metadata)),
  ).resolves.toBe(video.src);
  expect(logger.entries).toMatchObject([
    { level: "warn", message: "Failed to fetch Twitter video URL" },
  ]);
});
