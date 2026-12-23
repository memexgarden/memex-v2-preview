import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";

const ENRICHMENT_DONE_STATUS = "enrichment-done";

const CONTENT_ENTITY_VISIBILITY_RETRY_ATTEMPTS = 10;

function toMetadataObject(metadata: unknown): Record<string, unknown> {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return {};
  }

  return metadata as Record<string, unknown>;
}

export async function loadContentEntityForEnrichmentOutput(params: {
  deps: Pick<FunctionHandlerDeps, "storage">;
  entityId: string;
}): Promise<ContentEntity | null> {
  for (
    let attempt = 0;
    attempt < CONTENT_ENTITY_VISIBILITY_RETRY_ATTEMPTS;
    attempt += 1
  ) {
    const data = await params.deps.storage.contentEnrichment.getContentEntity(
      params.entityId,
    );

    if (data?.id && typeof data.type === "string") {
      return {
        ...toMetadataObject(data.metadata),
        status: data.lifecycle_status ?? undefined,
        id: data.id,
        type: data.type,
      } as ContentEntity & { status?: string };
    }

    await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
  }

  return null;
}

export async function markContentEntityEnrichmentDoneOnInsertBootstrap(params: {
  deps: Pick<FunctionHandlerDeps, "storage">;
  entityId: string;
}): Promise<boolean> {
  // Insert-triggered enrichment can race the enclosing transaction commit.
  // Retry until the row is visible, then set the enrichment-done marker
  // before the shared index handoff.
  for (
    let attempt = 0;
    attempt < CONTENT_ENTITY_VISIBILITY_RETRY_ATTEMPTS;
    attempt += 1
  ) {
    const contentEntityExists =
      await params.deps.storage.contentEnrichment.hasContentEntity(
        params.entityId,
      );

    if (!contentEntityExists) {
      await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
      continue;
    }

    await params.deps.storage.pageInteractions.setContentEntityMetadataStatus({
      contentEntityId: params.entityId,
      status: ENRICHMENT_DONE_STATUS,
    });

    return true;
  }

  return false;
}

export async function waitForContentEntityVisibility(params: {
  deps: Pick<FunctionHandlerDeps, "storage">;
  entityId: string;
}): Promise<boolean> {
  for (
    let attempt = 0;
    attempt < CONTENT_ENTITY_VISIBILITY_RETRY_ATTEMPTS;
    attempt += 1
  ) {
    if (
      await params.deps.storage.contentEnrichment.hasContentEntity(
        params.entityId,
      )
    ) {
      return true;
    }

    await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
  }

  return false;
}

export async function markContentEntityEnrichmentDone(params: {
  deps: Pick<FunctionHandlerDeps, "storage">;
  entityId: string;
}): Promise<void> {
  try {
    await params.deps.storage.pageInteractions.setContentEntityMetadataStatus({
      contentEntityId: params.entityId,
      status: ENRICHMENT_DONE_STATUS,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("Content entity not found")) {
      return;
    }
    throw error;
  }
}
