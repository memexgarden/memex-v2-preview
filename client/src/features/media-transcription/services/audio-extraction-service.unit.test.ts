// @vitest-environment happy-dom
import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import type { TweetContentEntity } from "@app/common/features/page-interactions/types";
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
  const fetchTweetById = vi.fn<
    (tweetId: string) => Promise<TweetContentEntity | null>
  >(async () => null);
  const unregister = createRpcServer(transport, {
    twitter: {
      events: new EventEmitter<unknown>(),
      remoteInterface: { fetchTweetById },
    },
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
  return { service, video, owner, logger, fetchTweetById };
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

const TWEET_VIDEO = {
  host_content_type: "twitter-tweet",
  host_content_id: "twitter:20",
} as VideoMetadata;

it("stops waiting for the post of a video when its reader leaves", async () => {
  const { service, video, owner, logger, fetchTweetById } = setup();
  const reached = Promise.withResolvers<void>();
  fetchTweetById.mockImplementationOnce(() => {
    reached.resolve();
    return new Promise(() => {});
  });
  const url = service.getServerTranscriptionUrl(video, TWEET_VIDEO, {
    signal: owner.signal,
  });
  await reached.promise;
  owner.abort();

  await expect(url).rejects.toBe(owner.signal.reason);
  expect(logger.entries).toEqual([]);
});

it.each([
  {
    name: "the post cannot be read",
    metadata: TWEET_VIDEO,
    read: async () => {
      throw new Error("Failed to fetch tweet data");
    },
  },
  {
    name: "the video has no post ID",
    metadata: { host_content_type: "twitter-tweet" } as VideoMetadata,
    read: async () => null,
  },
])("uses the page's video source when $name", async ({ metadata, read }) => {
  const { service, video, logger, fetchTweetById } = setup();
  fetchTweetById.mockImplementationOnce(read);
  video.src = "https://video.twimg.com/ext_tw_video/clip.mp4";

  await expect(
    service.getServerTranscriptionUrl(video, metadata),
  ).resolves.toBe(video.src);
  expect(logger.entries).toMatchObject([
    { message: "Failed to fetch Twitter video URL" },
  ]);
});
