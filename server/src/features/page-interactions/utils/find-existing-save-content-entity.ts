import type {
  ContentEntity,
  FunctionHandlerDeps,
} from "./save-content-entity-shared";
import {
  isSharedContentType,
  isUuidString,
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
export async function findExistingSaveContentEntity(params: {
  payload: SaveContentInputInternal;
  contentType: string;
  entityData: Partial<ContentEntity>;
  externalId: SaveContentInputInternal["data"]["external_id"];
  bookAliasKeys: string[];
  userId: string | null | undefined;
  authUserId: string;
  storage: Pick<FunctionHandlerDeps["storage"], "books" | "pageInteractions">;
}): Promise<ExistingSaveContentEntity> {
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
  if (data.id != null && !isUuidString(data.id)) {
    throw new Error("Content entity ID must be a valid UUID");
  }
  let existingBookContentId =
    contentType === "book" && bookAliasKeys.length > 0
      ? await storage.books?.findBookContentIdByAliasKeys(bookAliasKeys)
      : null;
  const isPersonalWebHtmlFallback =
    data.type === "web" &&
    data.public_web_scope === "user-scoped-web" &&
    shouldPreserveVerifiedWebPayload(data);
  if (isPersonalWebHtmlFallback) {
    if (!userId || !externalId) {
      throw new Error("A personal page copy requires a user and a page URL");
    }
    const personalContentId = await mapUserOwnedContentIdDeterministic({
      userId,
      type: "web",
      externalId: externalId as string,
    });
    data = { ...data, id: personalContentId };
    entityData = { ...entityData, id: personalContentId };
    payload = { ...payload, data };
  }
  let existingEntity =
    isPersonalWebHtmlFallback && data.id
      ? ((
          await storage.pageInteractions.getDirectContentEntitiesByIds(
            [data.id],
            { user_id: authUserId },
          )
        )[0] ?? null)
      : externalId &&
          (isSharedContentType(contentType) ||
            contentType === "web" ||
            contentType === "substack" ||
            contentType === "book")
        ? await storage.pageInteractions.getContentEntityByExternalId(
            externalId as string,
            authUserId,
          )
        : null;
  if (contentType === "book" && existingEntity?.type === "book") {
    existingBookContentId = existingEntity.id;
  }
  if (!existingEntity && existingBookContentId) {
    const [bookEntity] =
      await storage.pageInteractions.getDirectContentEntitiesByIds(
        [existingBookContentId],
        { user_id: authUserId },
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
}
