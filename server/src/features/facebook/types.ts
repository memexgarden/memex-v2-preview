import type { Effect } from "effect";
import type { FunctionHandlerDeps } from "../core/handlers/types";
import type { ImagesFetchedAsset } from "../images/services/types";
import type { FacebookContentEntity } from "@app/common/features/page-interactions/types";

export interface FacebookServiceInterface {
  fetchPost(postUrl: string): Effect.Effect<unknown, unknown>;
  fetchRemoteAsset(
    sourceUrl: string,
  ): Effect.Effect<ImagesFetchedAsset, unknown>;
}

/** Requests that go to Facebook without the social content provider. */
export interface DirectFacebookServiceInterface extends Pick<
  FacebookServiceInterface,
  "fetchRemoteAsset"
> {}

export type { FacebookContentEnrichmentCollaborators } from "./utils/content-enrichment";

export type FacebookPostOperations = {
  getFacebookPostData: (params: {
    deps: { services: Pick<FunctionHandlerDeps["services"], "facebook"> };
    sourceUrl: string;
    sourceExternalId?: string;
  }) => Effect.Effect<FacebookContentEntity, unknown>;
  mergeFacebookEntityForSave: (params: {
    existingEntity: FacebookContentEntity | null;
    incomingEntity: FacebookContentEntity;
  }) => FacebookContentEntity;
  resolveFacebookSourceUrl: (
    entity: Partial<FacebookContentEntity> & { url?: string },
  ) => string;
};
