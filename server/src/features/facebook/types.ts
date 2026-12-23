import type { FunctionHandlerDeps } from "../core/handlers/types";
import type { FacebookContentEntity } from "@app/common/features/page-interactions/types";

export interface FacebookServiceInterface {
  fetchPost(postUrl: string): Promise<unknown>;
  fetchRemoteAsset(
    sourceUrl: string,
  ): Promise<{ bytes: Uint8Array; contentType: string }>;
}

export type { FacebookContentEnrichmentCollaborators } from "./utils/content-enrichment";

export type FacebookPostOperations = {
  getFacebookPostData: (params: {
    deps: { services: Pick<FunctionHandlerDeps["services"], "facebook"> };
    sourceUrl: string;
    sourceExternalId?: string;
  }) => Promise<FacebookContentEntity>;
  mergeFacebookEntityForSave: (params: {
    existingEntity: FacebookContentEntity | null;
    incomingEntity: FacebookContentEntity;
  }) => FacebookContentEntity;
  resolveFacebookSourceUrl: (
    entity: Partial<FacebookContentEntity> & { url?: string },
  ) => string;
};
