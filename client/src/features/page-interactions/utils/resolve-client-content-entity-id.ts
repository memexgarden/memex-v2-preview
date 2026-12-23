import {
  isDeterministicUserOwnedContentType,
  isSharedContentType,
  isUuidString,
  mapPublicWebContentIdDeterministic,
  mapSharedContentIdDeterministic,
  mapUserOwnedContentIdDeterministic,
} from "@app/common/features/core/utils/content/content-id-policy";
import type {
  ContentType,
  PublicWebScope,
} from "@app/common/features/page-interactions/types";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import type { PageInteractionsBackgroundDeps } from "./operation-context";

export function ensureContentEntityUuid(id?: string): string {
  return isUuidString(id) ? id : generateUUID();
}

export async function resolveClientContentEntityId(
  deps: PageInteractionsBackgroundDeps,
  params: {
    contentType: ContentType;
    externalId: string;
    requestedId?: string;
    publicWebScope?: PublicWebScope;
    /** The account of the save. The default is the current account. */
    userId?: string;
  },
): Promise<string> {
  const { contentType, externalId, requestedId, publicWebScope } = params;

  if (contentType === "web" && publicWebScope === "shared-public-web") {
    return mapPublicWebContentIdDeterministic({ externalId });
  }

  if (isSharedContentType(contentType)) {
    return mapSharedContentIdDeterministic({
      type: contentType,
      externalId,
    });
  }

  if (isDeterministicUserOwnedContentType(contentType)) {
    const userId =
      params.userId ?? (await deps.services.auth.getCurrentUser())?.uid;
    if (!userId) {
      throw new Error("User ID is required");
    }

    return mapUserOwnedContentIdDeterministic({
      userId,
      type: contentType,
      externalId,
    });
  }

  return ensureContentEntityUuid(requestedId);
}
