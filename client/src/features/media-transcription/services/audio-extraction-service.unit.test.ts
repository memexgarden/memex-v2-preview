// @vitest-environment happy-dom
import { expect, it, onTestFinished, vi } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import { TestPermissionsService } from "@/features/permissions/services/test-service";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { AudioExtractionService } from "./audio-extraction-service";

it("closes the decoder on cancellation before the platform returns audio", async () => {
  const transport = new DirectRpcTransport();
  const permissions = new TestPermissionsService();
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
    logger: new MemoryLoggerService(),
  });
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
  vi.stubGlobal("fetch", async () => new Response(new Blob()));
  onTestFinished(() => {
    unregister();
    transport.destroy();
    vi.unstubAllGlobals();
  });
  const owner = new AbortController();
  const video = document.createElement("video");
  video.src = "blob:" + document.URL;
  const audio = service.extractAudioFromVideo(video, { signal: owner.signal });
  await decoding.promise;
  owner.abort();
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce(), {
    timeout: 300,
  });
  decoded.reject(new DOMException("Aborted", "AbortError"));
  await expect(audio).rejects.toBe(owner.signal.reason);
  expect(close).toHaveBeenCalledOnce();
});
