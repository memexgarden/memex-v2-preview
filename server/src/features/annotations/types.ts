import type { Effect } from "effect";
import type { EnrichContentOutput } from "@app/common/features/cloud-functions/services/types";

export interface AnnotationsStorageInterface {
  listReferencedContentIds(annotationContentId: string): Promise<string[]>;
}

export interface AnnotationEnrichmentLogicInterface {
  enrich(params: {
    entityId: string;
    userId: string;
    waitForEnrichment?: boolean;
  }): Effect.Effect<EnrichContentOutput, unknown>;
}
