import { Effect } from "effect";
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

const request = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

export function resolveClientContentEntityId(
  deps: PageInteractionsBackgroundDeps,
  params: {
    contentType: ContentType;
    externalId: string;
    requestedId?: string;
    publicWebScope?: PublicWebScope;
    /** The account of the save. The default is the current account. */
    userId?: string;
  },
): Effect.Effect<string, unknown> {
  const { contentType, externalId, requestedId, publicWebScope } = params;
  return Effect.gen(function* () {
    if (contentType === "web" && publicWebScope === "shared-public-web") {
      return yield* request(() =>
        mapPublicWebContentIdDeterministic({ externalId }),
      );
    }

    if (isSharedContentType(contentType)) {
      return yield* request(() =>
        mapSharedContentIdDeterministic({ type: contentType, externalId }),
      );
    }

    if (isDeterministicUserOwnedContentType(contentType)) {
      const userId =
        params.userId ??
        (yield* request(() => deps.services.auth.getCurrentUser()))?.uid;
      if (!userId) {
        return yield* Effect.fail(new Error("User ID is required"));
      }

      return yield* request(() =>
        mapUserOwnedContentIdDeterministic({
          userId,
          type: contentType,
          externalId,
        }),
      );
    }

    return ensureContentEntityUuid(requestedId);
  });
}
