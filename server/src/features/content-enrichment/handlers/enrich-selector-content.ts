import { Effect } from "effect";
import { arrayBufferToBase64 } from "@app/common/features/core/utils/blob-utils";
import type { EnrichContentOutput } from "@app/common/features/cloud-functions/services/types";
import type { SelectorEntity } from "@app/common/features/page-interactions/types";
import {
  getGlobalImageAssetPath,
  getPdfImageSelectorStoragePath,
} from "~/features/core/utils/image-url";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt, databaseStep } from "../../core/utils/attempt";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";

const PDF_IMAGE_SELECTOR_STORAGE_BUCKET = "pdf-assets";

type EnrichSelectorContentInput = {
  entity_id?: string;
  waitForEnrichment?: boolean;
};

function toSelectorMetadata(metadata: unknown): Partial<SelectorEntity> {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return {};
  }

  return metadata as Partial<SelectorEntity>;
}

function normalizeMimeType(value: string | null): string {
  return value?.split(";")[0].trim().toLowerCase() || "image/png";
}

async function resolvePdfImageSelectorStorageLocations(params: {
  deps: FunctionHandlerDeps;
  selectorId: string;
}): Promise<Array<{ bucket: string; path: string }>> {
  const targetId =
    await params.deps.storage.contentEnrichment.getSelectorPdfTargetId(
      params.selectorId,
    );

  if (!targetId) {
    throw new Error("Image selector is missing PDF target relationship");
  }

  return [
    {
      bucket: "images",
      path: getGlobalImageAssetPath(params.selectorId),
    },
    {
      bucket: PDF_IMAGE_SELECTOR_STORAGE_BUCKET,
      path: getPdfImageSelectorStoragePath({
        pdfContentEntityId: targetId,
        imageSelectorContentEntityId: params.selectorId,
      }),
    },
  ];
}

async function downloadSelectorImage(params: {
  deps: FunctionHandlerDeps;
  selectorId: string;
}): Promise<{ bytesBase64: string; mimeType: string }> {
  const storageLocations =
    await resolvePdfImageSelectorStorageLocations(params);
  for (const storageLocation of storageLocations) {
    const asset = await params.deps.storage.contentEnrichment.downloadAsset(
      storageLocation.bucket,
      storageLocation.path,
    );
    if (asset) {
      return {
        bytesBase64: arrayBufferToBase64(asset.bytes),
        mimeType: normalizeMimeType(asset.contentType),
      };
    }
  }

  throw new Error("Image selector storage object download returned empty");
}

function buildOutput(params: {
  rowId: string;
  metadata: Partial<SelectorEntity>;
  updated: boolean;
  message?: string;
  includeEntity?: boolean;
}): EnrichContentOutput {
  return {
    success: true,
    updated: params.updated,
    message: params.message,
    ...(params.includeEntity
      ? {
          entity: {
            ...params.metadata,
            id: params.rowId,
            type: "selector",
          } as SelectorEntity,
        }
      : {}),
  };
}

const enrichSelectorContentEffect = Effect.fnUntraced(function* (
  payload: EnrichSelectorContentInput,
  deps: FunctionHandlerDeps,
): Effect.fn.Return<EnrichContentOutput, unknown> {
  const entityId = payload.entity_id?.trim();
  if (!entityId) {
    return {
      success: true,
      updated: false,
      message: "No-op: missing entity_id",
    };
  }

  const row = yield* attempt(() =>
    deps.storage.contentEnrichment.getContentEntity(entityId),
  );
  if (!row || row.type !== "selector") {
    return {
      success: true,
      updated: false,
      message: "No-op: selector entity not found",
    };
  }

  const metadata = toSelectorMetadata(row.metadata);
  const output = {
    rowId: row.id,
    metadata,
    updated: false,
    includeEntity: payload.waitForEnrichment,
  };
  if (metadata.selector_type !== "image") {
    return buildOutput({
      ...output,
      message: "No-op: selector indexing bootstrap only",
    });
  }

  const { description: storedDescription } = metadata as {
    description?: unknown;
  };
  if (typeof storedDescription === "string" && storedDescription.trim()) {
    return buildOutput(output);
  }

  const image = yield* attempt(() =>
    downloadSelectorImage({ deps, selectorId: row.id }),
  );
  const { content } = yield* attempt((signal) =>
    deps.imageAnalysisWorkflow.analyzeImage(image, { signal }),
  );
  const description = content.trim();
  if (!description) {
    return buildOutput({
      ...output,
      message: "No-op: image selector enrichment unavailable",
    });
  }

  yield* databaseStep(() =>
    deps.storage.pageInteractions.patchContentEntityMetadata({
      contentEntityId: row.id,
      patch: { description },
    }),
  );
  return buildOutput({
    ...output,
    metadata: { ...metadata, description } as Partial<SelectorEntity>,
    updated: true,
  });
});

export function enrichSelectorContent(
  payload: EnrichSelectorContentInput,
  deps: FunctionHandlerDeps,
  options?: { signal?: AbortSignal },
): Promise<EnrichContentOutput> {
  return runBoundaryEffect(enrichSelectorContentEffect(payload, deps), options);
}
