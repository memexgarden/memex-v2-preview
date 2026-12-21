import { normalizeContentEntityForClient } from "./normalize-content-entity";
import type { SavedContentEntityWithJob } from "../logic/types";
import type { ContentReferences } from "@app/common/features/page-interactions/types";
import type {
  SaveContentBatchOutput,
  SaveContentOutput,
} from "@app/common/features/page-interactions/cloud-functions/types";

export function normalizeContentReferencesForClient(
  references: ContentReferences,
): ContentReferences {
  return {
    ...references,
    contentEntities: references.contentEntities.map((entity) =>
      normalizeContentEntityForClient(entity),
    ),
  };
}

export function normalizeSaveContentOutputForClient(
  result: SaveContentOutput,
): SavedContentEntityWithJob {
  const entity = normalizeContentEntityForClient(result.entity);
  const entities = result.entities.map((returnedEntity) =>
    normalizeContentEntityForClient(returnedEntity),
  );

  return {
    ...entity,
    entities,
    ...(result.jobId ? { jobId: result.jobId } : {}),
  };
}

export function isSaveContentBatchOutput(
  result: unknown,
): result is SaveContentBatchOutput {
  return Array.isArray((result as SaveContentBatchOutput).results);
}

export function isSaveContentOutput(
  result: unknown,
): result is SaveContentOutput {
  return (
    isRecordValue(result) &&
    isRecordValue(result.entity) &&
    Array.isArray(result.entities) &&
    typeof result.isNew === "boolean"
  );
}

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value);
}
