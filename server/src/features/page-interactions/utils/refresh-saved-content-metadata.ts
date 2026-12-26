import { Effect } from "effect";
import { attemptWrite } from "../../core/utils/attempt";
import { mergeTwitterMedia } from "./merge-twitter-media";
import { needsYoutubeAsyncEnrichment } from "./needs-youtube-async-enrichment";
import { needsYoutubeMetadataRefresh } from "./needs-youtube-metadata-refresh";
import type {
  BookContentEntity,
  ContentEntity,
  FunctionHandlerDeps,
  PageEntity,
  TweetContentEntity,
  YoutubeVideoLikeContentEntity,
} from "./save-content-entity-shared";
import { normalizeTwitterMediaEntries } from "./save-content-entity-shared";
import { toContentMetadata } from "./to-content-metadata";

/** Updates the stored content with the metadata that the save fetched. */
export function refreshSavedContentMetadata(params: {
  contentEntityId: string;
  contentType: string;
  entityData: Partial<ContentEntity>;
  existingEntity: ContentEntity | null;
  bookAliasKeys: string[];
  metadataToRefresh: Partial<ContentEntity> | undefined;
  missingWebMetadataToRefresh: Partial<PageEntity> | null;
  storedTwitterEntity: ContentEntity | null;
  incomingTwitterMedia: TweetContentEntity["media"];
  shouldShortCircuitExistingTwitterSave: boolean;
  skipUserLibrary: boolean | undefined;
  authUserId: string;
  storage: Pick<FunctionHandlerDeps["storage"], "books" | "pageInteractions">;
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const {
      contentEntityId,
      contentType,
      entityData,
      existingEntity,
      bookAliasKeys,
      metadataToRefresh,
      missingWebMetadataToRefresh,
      storedTwitterEntity,
      incomingTwitterMedia,
      shouldShortCircuitExistingTwitterSave,
      skipUserLibrary,
      authUserId,
      storage,
    } = params;
    if (contentType === "book" && bookAliasKeys.length > 0) {
      yield* attemptWrite(() =>
        storage.books?.upsertBookIdentityAliases(
          bookAliasKeys.map((aliasKey) => ({
            aliasKey,
            bookContentId: contentEntityId,
            aliasSource: aliasKey.startsWith("isbn:") ? "isbn" : "kindle",
            confidence: "high",
            metadata: {
              source_identity:
                (entityData as Partial<BookContentEntity>).source_identity ??
                "kindle",
            },
          })),
        ),
      );
    }

    if (metadataToRefresh) {
      yield* attemptWrite(() =>
        storage.pageInteractions.updateContentEntity({
          userId: authUserId,
          contentEntityId,
          data: toContentMetadata(metadataToRefresh),
        }),
      );
    }

    if (
      contentType === "twitter" &&
      incomingTwitterMedia.length &&
      storedTwitterEntity &&
      !shouldShortCircuitExistingTwitterSave
    ) {
      yield* attemptWrite(() =>
        storage.pageInteractions.updateContentEntity({
          userId: authUserId,
          contentEntityId,
          data: {
            media: mergeTwitterMedia({
              baseMedia: normalizeTwitterMediaEntries(storedTwitterEntity),
              incomingMedia: incomingTwitterMedia,
            }),
          },
        }),
      );
    }

    if (missingWebMetadataToRefresh) {
      yield* attemptWrite(() =>
        storage.pageInteractions.updateContentEntity({
          userId: authUserId,
          contentEntityId,
          data: toContentMetadata(missingWebMetadataToRefresh),
        }),
      );
    }

    if (
      (contentType === "youtube" || contentType === "youtubeShorts") &&
      (existingEntity?.type === "youtube" ||
        existingEntity?.type === "youtubeShorts") &&
      (skipUserLibrary ||
        needsYoutubeAsyncEnrichment(
          entityData as Partial<YoutubeVideoLikeContentEntity>,
        ) ||
        needsYoutubeMetadataRefresh(
          entityData as Partial<YoutubeVideoLikeContentEntity>,
        ))
    ) {
      yield* attemptWrite(() =>
        storage.pageInteractions.updateContentEntity({
          userId: authUserId,
          contentEntityId,
          data: toContentMetadata(entityData),
        }),
      );
    }
  });
}
