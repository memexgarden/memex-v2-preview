import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";
import { arrayBufferToBase64 } from "@app/common/features/core/utils/blob-utils";
import { Effect } from "effect";
import {
  getPublicAssetUrl,
  type ImageRenderProfileId,
} from "~/features/core/utils/image-url";
import type { BackendServicesModules } from "../../core/types";
import { createOpenRouterChatModelConfig } from "~/features/core/utils/open-router-model-config";
import { getContentProcessingBillingContext } from "../../core/utils/content-processing-billing-context";
import type { ImageAnalysisInput, ImageAnalysisResult } from "../types";
import type { ImagesStorageInterface } from "../storage/types";

function normalizeMimeType(value: string | null): string {
  return value?.split(";")[0].trim().toLowerCase() || "image/webp";
}

function normalizeAssetPath(path: string): string {
  return path.trim().replace(/^\/+/, "");
}

function getPathVariants(path: string): string[] {
  const normalizedPath = normalizeAssetPath(path);
  const withoutImagesPrefix = normalizedPath.startsWith("images/")
    ? normalizedPath.slice("images/".length)
    : null;

  return [
    normalizedPath,
    ...(withoutImagesPrefix && withoutImagesPrefix.length > 0
      ? [withoutImagesPrefix]
      : []),
  ];
}

function buildDirectStorageFallbackUrl(
  path: string,
  runtimeConfig: BackendServicesModules["runtimeConfig"],
): string | null {
  const transformedUrl = getPublicAssetUrl(
    {
      path,
      profile: "analysis",
    },
    runtimeConfig,
  );
  const marker = "/api/v1/functions/public-image/";
  const markerIndex = transformedUrl.indexOf(marker);
  if (markerIndex === -1) {
    return null;
  }

  const baseUrl = transformedUrl.slice(0, markerIndex);
  return `${baseUrl}/api/v1/storage/object/public/${normalizeAssetPath(path)}`;
}

function buildImageCandidateUrls(params: {
  path: string;
  profile: ImageRenderProfileId;
  runtimeConfig: BackendServicesModules["runtimeConfig"];
}): string[] {
  const candidates: string[] = [];
  for (const pathVariant of getPathVariants(params.path)) {
    candidates.push(
      getPublicAssetUrl(
        {
          path: pathVariant,
          profile: params.profile,
        },
        params.runtimeConfig,
      ),
    );

    if (params.profile !== "original") {
      candidates.push(
        getPublicAssetUrl(
          {
            path: pathVariant,
            profile: "original",
          },
          params.runtimeConfig,
        ),
      );
    }

    const directStorageFallback = buildDirectStorageFallbackUrl(
      pathVariant,
      params.runtimeConfig,
    );
    if (directStorageFallback) {
      candidates.push(directStorageFallback);
    }
  }

  return [...new Set(candidates)];
}

export type ImageAnalysisDeps = {
  services: Pick<
    BackendServicesModules,
    "images" | "openRouter" | "runtimeConfig"
  >;
  storage?: ImagesStorageInterface;
};

export class ImageAnalysisPlugin extends LogicPlugin<
  ImageAnalysisDeps,
  Record<string, never>
> {
  constructor(deps: ImageAnalysisDeps) {
    super({ deps, initialState: {} });
  }

  async analyzeImage(input: ImageAnalysisInput): Promise<ImageAnalysisResult> {
    const model = "qwen/qwen3.5-flash-02-23"; // Using a confirmed working model
    const prompt = `Extract all visible text from this image. Then provide a brief, search-oriented visual description for vector indexing.
The description should help retrieval, not read like prose.

Rules for Description:
- Use 3-12 short keywords or noun phrases separated by commas.
- Focus on visible objects, people, colors, shapes, scene type, and notable visual style.
- Prefer concrete searchable terms over full sentences.
- Do not describe what is absent.
- Do not repeat the same idea with synonyms or filler.

Rules for Text:
- Include a \`Text:\` line only when visible text is actually present in the image.
- If no visible text is present, omit the \`Text:\` line entirely.
- Do not write placeholders such as "No text visible in the image."

Format your response exactly as:
Text: [Extracted text (only if text available, else omit this section)]
Description: [Brief comma-separated keywords or short phrases]`;

    const result = await this.deps.services.openRouter.chat({
      model: createOpenRouterChatModelConfig(model),
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: prompt,
            },
            {
              type: "image_url",
              image_url: {
                url: `data:${input.mimeType};base64,${input.bytesBase64}`,
              },
            },
          ],
        },
      ],
      billingContext: getContentProcessingBillingContext({
        processingJobId: crypto.randomUUID(),
      }),
    });

    return {
      content: result.content,
      usageMetadata: result.usage || {
        prompt_tokens: 0,
        completion_tokens: 0,
        total_tokens: 0,
      },
    };
  }

  downloadTransformedStorageImage(params: {
    path: string;
    profile?: ImageRenderProfileId;
  }): Effect.Effect<ImageAnalysisInput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const candidateUrls = yield* Effect.try({
        try: () =>
          buildImageCandidateUrls({
            path: params.path,
            profile: params.profile ?? "analysis",
            runtimeConfig: this.deps.services.runtimeConfig,
          }),
        catch: (error) => error,
      });
      let lastFailedStatus: number | null = null;
      const { storage } = this.deps;
      // When direct storage download is available, keep URL fetch probes short so
      // unreachable transform endpoints do not stall the indexing/upload flow.
      const timeoutMs = storage ? 300 : 2_000;

      for (const sourceUrl of candidateUrls) {
        const result = yield* Effect.tryPromise({
          try: () =>
            this.deps.services.images.tryFetchTransformedImageAsset({
              sourceUrl,
              timeoutMs,
            }),
          catch: (error) => error,
        }).pipe(Effect.catch(() => Effect.succeed(null)));
        if (!result) continue;
        if (!result.ok) {
          lastFailedStatus = result.status;
          continue;
        }

        return { bytesBase64: result.bytesBase64, mimeType: result.mimeType };
      }

      if (storage) {
        for (const storagePath of getPathVariants(params.path)) {
          const data = yield* storage.downloadImageAssetEffect({ storagePath });
          if (data) {
            const bytes = yield* Effect.tryPromise({
              try: () => data.arrayBuffer(),
              catch: (error) => error,
            });
            return {
              bytesBase64: arrayBufferToBase64(bytes),
              mimeType: normalizeMimeType(data.type),
            };
          }
        }
      }

      return yield* Effect.fail(
        new Error(
          `Failed to fetch transformed storage image (status ${lastFailedStatus ?? "unknown"})`,
        ),
      );
    });
  }

  analyzeTransformedStorageImage(params: {
    path: string;
    profile?: ImageRenderProfileId;
  }): Effect.Effect<string | undefined, unknown> {
    return Effect.gen({ self: this }, function* () {
      const image = yield* this.downloadTransformedStorageImage(params);
      const { content } = yield* Effect.tryPromise({
        try: () => this.analyzeImage(image),
        catch: (error) => error,
      });
      const normalized = content.trim();
      return normalized.length > 0 ? normalized : undefined;
    });
  }

  async analyzeRemoteImageForIndexing(params: {
    sourceUrl: string;
  }): Promise<string | undefined> {
    const asset = await this.deps.services.images.fetchRemoteImageForAnalysis(
      params.sourceUrl,
    );
    const { content } = await this.analyzeImage(asset);
    const normalized = content.trim();
    return normalized.length > 0 ? normalized : undefined;
  }
}
