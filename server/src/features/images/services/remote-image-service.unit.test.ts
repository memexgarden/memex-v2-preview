import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { Cause, Effect, Exit } from "effect";
import { describe, expect, it, vi } from "vitest";
import { SafeOutboundRequestService } from "../../core/services/safe-outbound-request-service";
import { ONE_PIXEL_PNG_BYTES } from "../../core/tests/test-service-images";
import {
  fetchRemoteRasterImageEffect,
  RemoteImageService,
} from "./remote-image-service";

const PUBLIC_DNS = async () => ["93.184.216.34"];

function createLogger(): {
  logger: LoggerServiceInterface;
  errors: unknown[];
} {
  const errors: unknown[] = [];
  const noop = () => undefined;
  return {
    errors,
    logger: {
      debug: noop,
      info: noop,
      warn: noop,
      error: (message, fields) => {
        errors.push({ message, fields });
      },
    },
  };
}

describe("RemoteImageService", () => {
  it("sniffs MIME type from image bytes lazily and ignores remote Content-Type headers", async () => {
    let fetchCalls = 0;
    const outbound = new SafeOutboundRequestService(async () => {
      fetchCalls += 1;
      return new Response(ONE_PIXEL_PNG_BYTES, {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    }, PUBLIC_DNS);
    const { logger, errors } = createLogger();
    const service = new RemoteImageService({ outbound, logger });

    const effect = service.downloadAsBase64Effect(
      "https://example.com/pixel.png",
    );
    expect(fetchCalls).toBe(0);

    const downloaded = await Effect.runPromise(effect);
    expect(fetchCalls).toBe(1);
    expect(downloaded).toEqual({
      bytesBase64: Buffer.from(ONE_PIXEL_PNG_BYTES).toString("base64"),
      mimeType: "image/png",
    });
    expect(errors).toEqual([]);

    const asset = await Effect.runPromise(
      fetchRemoteRasterImageEffect(outbound, "https://example.com/pixel.png", {
        failureMessage: "Failed to fetch image",
      }),
    );
    expect(asset.contentType).toBe("image/png");
    expect(
      Buffer.from(asset.bytes).equals(Buffer.from(ONE_PIXEL_PNG_BYTES)),
    ).toBe(true);
  });

  it("propagates Effect cancellation without logging a download failure", async () => {
    let fetchSignal: AbortSignal | undefined;
    const started = Promise.withResolvers<void>();
    const outbound = new SafeOutboundRequestService((_url, init) => {
      fetchSignal = init?.signal ?? undefined;
      started.resolve();
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          "abort",
          () =>
            reject(
              init.signal?.reason ?? new DOMException("Aborted", "AbortError"),
            ),
          { once: true },
        );
      });
    }, PUBLIC_DNS);
    const { logger, errors } = createLogger();
    const service = new RemoteImageService({ outbound, logger });

    const caller = new AbortController();
    const pending = Effect.runPromiseExit(
      service.downloadAsBase64Effect("https://example.com/slow.png"),
      { signal: caller.signal },
    );

    await started.promise;
    caller.abort();

    const exit = await pending;
    expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(
      true,
    );
    expect(fetchSignal?.aborted).toBe(true);
    expect(errors).toEqual([]);
  });

  it("interrupts without logging when the download signal is aborted", async () => {
    const { logger, errors } = createLogger();
    const outbound = new SafeOutboundRequestService(vi.fn(), PUBLIC_DNS);
    const service = new RemoteImageService({ outbound, logger });
    const exit = await Effect.runPromiseExit(
      service.downloadAsBase64Effect("https://example.com/slow.png", {
        signal: AbortSignal.abort(),
      }),
    );
    expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(
      true,
    );
    expect(errors).toEqual([]);
  });

  it("returns undefined and logs on non-raster or HTTP error responses", async () => {
    const fetchMock = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response("not-an-image", { status: 200 }))
      .mockResolvedValueOnce(new Response("missing", { status: 404 }));
    const outbound = new SafeOutboundRequestService(fetchMock, PUBLIC_DNS);
    const { logger, errors } = createLogger();
    const service = new RemoteImageService({ outbound, logger });

    expect(
      await Effect.runPromise(
        service.downloadAsBase64Effect("https://example.com/bad"),
      ),
    ).toBe(undefined);
    expect(errors).toHaveLength(1);

    await expect(
      Effect.runPromise(
        fetchRemoteRasterImageEffect(outbound, "https://example.com/404", {
          failureMessage: "Failed to fetch remote image",
        }),
      ),
    ).rejects.toThrow("Failed to fetch remote image (status 404)");
  });
});
