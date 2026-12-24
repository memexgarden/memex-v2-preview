import { Effect } from "effect";
import {
  RequestCancelledError,
  runBoundaryEffect,
} from "../../core/utils/boundary-effect";
import { readEffect } from "../../core/utils/read-effect";
import {
  ImageRenderSourceFetchError,
  type ImageRenderSourceFetchResult,
  type ImageRenderSourceServiceInterface,
} from "./types";

type SourceRequest = Parameters<
  ImageRenderSourceServiceInterface["fetchSourceImage"]
>[0];

async function refuseResponse(
  response: Response,
  error: ImageRenderSourceFetchError,
): Promise<never> {
  await response.body?.cancel().catch(() => {});
  throw error;
}

async function readSourceBody(
  response: Response,
  maxBytes: number,
): Promise<Buffer> {
  const tooLarge = new ImageRenderSourceFetchError(
    413,
    "SourceTooLarge",
    `Source image exceeds maximum size of ${maxBytes} bytes`,
  );
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    return refuseResponse(response, tooLarge);
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  if (response.body) {
    for await (const chunk of response.body) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buffer.byteLength;
      if (totalBytes > maxBytes) throw tooLarge;
      chunks.push(buffer);
    }
  }
  return Buffer.concat(chunks, totalBytes);
}

export class ImageRenderSourceService implements ImageRenderSourceServiceInterface {
  constructor(private readonly deps: { fetch: typeof globalThis.fetch }) {}

  async fetchSourceImage(
    params: SourceRequest,
  ): Promise<ImageRenderSourceFetchResult> {
    try {
      return await runBoundaryEffect(this.readSource(params), {
        signal: params.signal,
      });
    } catch (error) {
      if (!(error instanceof RequestCancelledError)) throw error;
      throw new ImageRenderSourceFetchError(
        499,
        "RequestAborted",
        "Image render request was aborted",
      );
    }
  }

  private readSource({
    maxBytes,
    sourceUrl,
    timeoutMs,
  }: SourceRequest): Effect.Effect<
    ImageRenderSourceFetchResult,
    ImageRenderSourceFetchError
  > {
    return Effect.suspend(() => {
      let step = { name: "fetch", ongoing: "fetching" };
      // One step, so that one signal covers the headers and the body.
      return readEffect(async (signal) => {
        const response = await this.deps.fetch(sourceUrl, {
          method: "GET",
          redirect: "follow",
          signal,
        });
        step = { name: "read", ongoing: "reading" };
        if (response.status === 404) {
          return refuseResponse(
            response,
            new ImageRenderSourceFetchError(
              404,
              "SourceNotFound",
              "Source image not found",
            ),
          );
        }
        if (!response.ok) {
          return refuseResponse(
            response,
            new ImageRenderSourceFetchError(
              502,
              "SourceFetchFailed",
              `Failed to fetch source image (status ${response.status})`,
            ),
          );
        }
        return {
          bytes: await readSourceBody(response, maxBytes),
          contentType: response.headers.get("content-type"),
          etag: response.headers.get("etag"),
          lastModified: response.headers.get("last-modified"),
        };
      }).pipe(
        Effect.mapError((error) =>
          error instanceof ImageRenderSourceFetchError
            ? error
            : new ImageRenderSourceFetchError(
                502,
                "SourceFetchFailed",
                `Failed to ${step.name} source image${
                  error instanceof Error ? `: ${error.message}` : ""
                }`,
              ),
        ),
        Effect.timeoutOrElse({
          duration: timeoutMs,
          orElse: () =>
            Effect.fail(
              new ImageRenderSourceFetchError(
                504,
                "SourceFetchTimeout",
                `Timed out ${step.ongoing} source image`,
              ),
            ),
        }),
      );
    });
  }
}
