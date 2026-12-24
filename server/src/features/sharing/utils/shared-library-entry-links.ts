import { Effect } from "effect";
import { runBoundaryEffect } from "~/features/core/utils/boundary-effect";
import type {
  EnsureSharedLibraryEntryLinkInput,
  EnsureSharedLibraryEntryLinkOutput,
  ListSharedLibraryEntryLinksInput,
  ListSharedLibraryEntryLinksOutput,
} from "@app/common/features/sharing/types";
import {
  generateSecretToken,
  hashSecretToken,
} from "@app/common/features/core/utils/secret-token";
import type {
  FunctionHandlerDeps,
  SharingRuntimeWorkflow,
} from "~/features/core/handlers/types";
import { DEFAULT_SHARED_LIBRARY_ENTRY_RESOURCE_TYPE } from "../../core/utils/sharing-access";
import type { SharingStorageInterface } from "../storage/types";
import {
  toLibraryLinkItem,
  toListedLibraryLinkItem,
} from "./shared-link-items";

/** Saves content for the current request. */
type SaveContentEntity = (
  input: Parameters<SharingRuntimeWorkflow["saveContentEntity"]>[0],
) => ReturnType<SharingRuntimeWorkflow["saveContentEntity"]>;

function isDuplicateSharedResourceError(error: unknown): boolean {
  const errorObj = error as {
    message?: unknown;
    details?: unknown;
    hint?: unknown;
    code?: unknown;
  };
  const message =
    `${errorObj.message ?? ""} ${errorObj.details ?? ""} ${errorObj.hint ?? ""}`.toLowerCase();
  const code = String(errorObj.code ?? "").toLowerCase();

  return (
    code === "23505" ||
    message.includes("duplicate") ||
    message.includes("unique")
  );
}

export async function ensureSharedLibraryEntryLink({
  input,
  userId,
  sharing,
  crypto,
  saveContentEntity,
}: {
  input: EnsureSharedLibraryEntryLinkInput;
  userId: string;
  sharing: Pick<
    SharingStorageInterface,
    | "createSharedResource"
    | "getOwnedPublicSharedLibraryEntryResourceByContentId"
    | "getShareableContentEntityById"
    | "getUserLibraryEntryIdForContentId"
  >;
  crypto: FunctionHandlerDeps["services"]["crypto"];
  saveContentEntity: SaveContentEntity;
}): Promise<EnsureSharedLibraryEntryLinkOutput> {
  const contentId = input.contentId?.trim();
  if (!contentId) {
    throw new Error("Content ID is required");
  }
  if (
    input.accessMode !== "public_link" &&
    input.accessMode !== "public_link_contribute"
  ) {
    throw new Error("Share access mode is not supported");
  }

  const resolvedContentId = await ensureContentEntityForShare({
    sharing,
    saveContentEntity,
    input,
    contentId,
    userId,
  });

  const contentEntity = await runBoundaryEffect(
    sharing.getShareableContentEntityById({
      ownerUserId: userId,
      contentEntityId: resolvedContentId,
    }),
  );

  if (!contentEntity) {
    throw Object.assign(new Error("Content entity not found"), {
      httpStatus: 404,
    });
  }

  const libraryEntryId = await runBoundaryEffect(
    sharing.getUserLibraryEntryIdForContentId({
      userId,
      contentEntityId: contentEntity.id,
    }),
  );
  if (!libraryEntryId) {
    throw Object.assign(new Error("User library entry not found"), {
      httpStatus: 404,
    });
  }

  const existingSharedResource = await runBoundaryEffect(
    sharing.getOwnedPublicSharedLibraryEntryResourceByContentId({
      ownerUserId: userId,
      contentEntityId: contentEntity.id,
    }),
  );

  if (existingSharedResource) {
    return toLibraryLinkItem({
      sharedResource: existingSharedResource,
      libraryEntryId,
      contentEntity,
    });
  }

  const publicToken = generateSecretToken(crypto);

  try {
    const sharedResource = await sharing.createSharedResource({
      owner_user_id: userId,
      resource_type: DEFAULT_SHARED_LIBRARY_ENTRY_RESOURCE_TYPE,
      resource_id: contentEntity.id,
      external_id: contentEntity.external_id?.trim() || null,
      access_mode: input.accessMode,
      public_token: publicToken,
      public_token_hash: await hashSecretToken(crypto, publicToken),
      metadata: {},
    });

    return toLibraryLinkItem({
      sharedResource,
      libraryEntryId,
      contentEntity,
    });
  } catch (error) {
    if (!isDuplicateSharedResourceError(error)) {
      throw error;
    }

    const sharedResource = await runBoundaryEffect(
      sharing.getOwnedPublicSharedLibraryEntryResourceByContentId({
        ownerUserId: userId,
        contentEntityId: contentEntity.id,
      }),
    );

    if (!sharedResource) {
      throw error;
    }

    return toLibraryLinkItem({
      sharedResource,
      libraryEntryId,
      contentEntity,
    });
  }
}

async function ensureContentEntityForShare({
  sharing,
  saveContentEntity,
  ...params
}: {
  input: EnsureSharedLibraryEntryLinkInput;
  contentId: string;
  userId: string;
  sharing: Pick<SharingStorageInterface, "getShareableContentEntityById">;
  saveContentEntity: SaveContentEntity;
}): Promise<string> {
  const existingContentEntity = await runBoundaryEffect(
    sharing.getShareableContentEntityById({
      ownerUserId: params.userId,
      contentEntityId: params.contentId,
    }),
  );
  if (existingContentEntity) {
    return existingContentEntity.id;
  }

  if (!params.input.unsavedContent) {
    return params.contentId;
  }

  const unsavedEntity = {
    ...params.input.unsavedContent.entity,
    id:
      typeof params.input.unsavedContent.entity.id === "string"
        ? params.input.unsavedContent.entity.id
        : params.contentId,
  };

  const saved = await saveContentEntity({
    data: unsavedEntity,
    ...(params.input.unsavedContent.skipFetchHydration
      ? { skipFetchHydration: true }
      : {}),
  });

  return saved.entity.id;
}

export function listSharedLibraryEntryLinks({
  input,
  userId,
  sharing,
}: {
  input: ListSharedLibraryEntryLinksInput;
  userId: string;
  sharing: Pick<
    SharingStorageInterface,
    | "getOwnedPublicSharedLibraryEntryResourceByContentId"
    | "getShareableContentEntityById"
    | "getUserLibraryEntryIdForContentId"
    | "listOwnedPublicSharedResources"
  >;
}): Effect.Effect<ListSharedLibraryEntryLinksOutput, unknown> {
  return Effect.gen(function* () {
    const contentId = input.contentId?.trim();
    if (contentId) {
      const sharedResource =
        yield* sharing.getOwnedPublicSharedLibraryEntryResourceByContentId({
          ownerUserId: userId,
          contentEntityId: contentId,
        });

      if (!sharedResource) {
        return { links: [] };
      }

      const contentEntity = yield* sharing.getShareableContentEntityById({
        ownerUserId: userId,
        contentEntityId: contentId,
      });

      if (!contentEntity) {
        return { links: [] };
      }

      const libraryEntryId = yield* sharing.getUserLibraryEntryIdForContentId({
        userId,
        contentEntityId: contentEntity.id,
      });
      if (!libraryEntryId) {
        return { links: [] };
      }

      const link = toListedLibraryLinkItem({
        input,
        resource: sharedResource,
        libraryEntryId,
        contentEntity,
      });
      return { links: link ? [link] : [] };
    }

    const resources = yield* sharing.listOwnedPublicSharedResources({
      ownerUserId: userId,
      resourceType: "library_entry",
      includeGranted: true,
    });

    const links = yield* Effect.forEach(
      resources,
      (resource) =>
        Effect.gen(function* () {
          if (typeof resource.resource_id !== "string") {
            return null;
          }
          const contentEntityId = resource.resource_id;

          const contentEntity = yield* sharing.getShareableContentEntityById({
            ownerUserId: userId,
            contentEntityId,
          });

          if (!contentEntity) {
            return null;
          }

          const libraryEntryId =
            yield* sharing.getUserLibraryEntryIdForContentId({
              userId,
              contentEntityId: contentEntity.id,
            });
          if (!libraryEntryId) {
            return null;
          }

          return toListedLibraryLinkItem({
            input,
            resource,
            libraryEntryId,
            contentEntity,
          });
        }),
      { concurrency: "unbounded" },
    );

    return { links: links.filter((link) => link != null) };
  });
}
