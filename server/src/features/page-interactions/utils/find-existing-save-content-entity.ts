import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import type { SavedPage } from "./find-reusable-saved-page";
import type {
  ContentEntity,
  FunctionHandlerDeps,
} from "./save-content-entity-shared";
import {
  isSharedContentType,
  isUuidString,
  mapSharedContentIdDeterministic,
  mapUserOwnedContentIdDeterministic,
} from "./save-content-entity-shared";
import { shouldPreserveVerifiedWebPayload } from "./should-preserve-verified-web-payload";
import type { SaveContentInputInternal } from "../logic/types";

export type ExistingSaveContentEntity = {
  payload: SaveContentInputInternal;
  entityData: Partial<ContentEntity>;
  existingEntity: ContentEntity | null;
  existingBookContentId: string | null | undefined;
  isPersonalWebHtmlFallback: boolean;
};

/** Finds the stored content of a save. A personal page copy gets its own ID. */
export function findExistingSaveContentEntity(params: {
  payload: SaveContentInputInternal;
  contentType: string;
  entityData: Partial<ContentEntity>;
  externalId: SaveContentInputInternal["data"]["external_id"];
  bookAliasKeys: string[];
  savedPage: SavedPage | null;
  userId: string | null | undefined;
  authUserId: string;
  storage: Pick<FunctionHandlerDeps["storage"], "books" | "pageInteractions">;
}): Effect.Effect<ExistingSaveContentEntity, unknown> {
  return Effect.gen(function* () {
    const {
      contentType,
      externalId,
      bookAliasKeys,
      userId,
      authUserId,
      storage,
    } = params;
    let { payload, entityData } = params;
    let { data } = payload;
    if (params.savedPage) {
      return {
        payload,
        entityData,
        existingEntity: params.savedPage,
        existingBookContentId: null,
        isPersonalWebHtmlFallback: false,
      };
    }
    if (data.id != null && !isUuidString(data.id)) {
      return yield* Effect.fail(
        new Error("Content entity ID must be a valid UUID"),
      );
    }
    let existingBookContentId =
      contentType === "book" && bookAliasKeys.length > 0
        ? yield* attempt(() =>
            storage.books?.findBookContentIdByAliasKeys(bookAliasKeys),
          )
        : null;
    const isPersonalWebHtmlFallback =
      data.type === "web" &&
      data.public_web_scope === "user-scoped-web" &&
      shouldPreserveVerifiedWebPayload(data);
    if (isPersonalWebHtmlFallback) {
      if (!userId || !externalId) {
        return yield* Effect.fail(
          new Error("A personal page copy requires a user and a page URL"),
        );
      }
      const personalContentId = yield* attempt(() =>
        mapUserOwnedContentIdDeterministic({
          userId,
          type: "web",
          externalId: externalId as string,
        }),
      );
      data = { ...data, id: personalContentId };
      entityData = { ...entityData, id: personalContentId };
      payload = { ...payload, data };
    }
    const personalId = data.id;
    let existingEntity =
      isPersonalWebHtmlFallback && personalId
        ? ((yield* attempt(() =>
            storage.pageInteractions.getDirectContentEntitiesByIds(
              [personalId],
              {
                user_id: authUserId,
              },
            ),
          ))[0] ?? null)
        : externalId &&
            (isSharedContentType(contentType) ||
              contentType === "web" ||
              contentType === "substack" ||
              contentType === "book")
          ? yield* attempt(() =>
              storage.pageInteractions.getContentEntityByExternalId(
                externalId as string,
                authUserId,
              ),
            )
          : null;
    // The lookup knows only the ID, and a profile of another service can have
    // the same name.
    if (
      externalId &&
      existingEntity &&
      isSharedContentType(contentType) &&
      !isSameKindOfContent(existingEntity.type, contentType)
    ) {
      const sharedContentId = yield* attempt(() =>
        mapSharedContentIdDeterministic({ type: contentType, externalId }),
      );
      const [storedEntity] = yield* attempt(() =>
        storage.pageInteractions.getDirectContentEntitiesByIds(
          [sharedContentId],
          { user_id: authUserId },
        ),
      );
      existingEntity =
        storedEntity && isSameKindOfContent(storedEntity.type, contentType)
          ? storedEntity
          : null;
    }
    if (contentType === "book" && existingEntity?.type === "book") {
      existingBookContentId = existingEntity.id;
    }
    if (!existingEntity && existingBookContentId) {
      const [bookEntity] = yield* attempt(() =>
        storage.pageInteractions.getDirectContentEntitiesByIds(
          [existingBookContentId],
          { user_id: authUserId },
        ),
      );
      existingEntity = bookEntity ?? null;
    }
    return {
      payload,
      entityData,
      existingEntity,
      existingBookContentId,
      isPersonalWebHtmlFallback,
    };
  });
}

/** A save of a video uses the stored data of its Short, and the reverse. */
function isSameKindOfContent(storedType: string, savedType: string): boolean {
  const isVideo = (type: string) =>
    type === "youtube" || type === "youtubeShorts";
  return (
    storedType === savedType || (isVideo(storedType) && isVideo(savedType))
  );
}
