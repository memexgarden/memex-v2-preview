import { Effect } from "effect";
import { attempt, attemptSync } from "~/features/core/utils/attempt";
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

/** A started write finishes, also when the request ends. */
const write = <A>(run: () => Promise<A>) =>
  Effect.uninterruptible(attempt(run));

export function ensureSharedLibraryEntryLink({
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
}): Effect.Effect<EnsureSharedLibraryEntryLinkOutput, unknown> {
  return Effect.gen(function* () {
    const contentId = input.contentId?.trim();
    if (!contentId) {
      return yield* Effect.fail(new Error("Content ID is required"));
    }
    if (
      input.accessMode !== "public_link" &&
      input.accessMode !== "public_link_contribute"
    ) {
      return yield* Effect.fail(
        new Error("Share access mode is not supported"),
      );
    }

    const resolvedContentId = yield* ensureContentEntityForShare({
      sharing,
      saveContentEntity,
      input,
      contentId,
      userId,
    });

    const contentEntity = yield* sharing.getShareableContentEntityById({
      ownerUserId: userId,
      contentEntityId: resolvedContentId,
    });
    if (!contentEntity) {
      return yield* Effect.fail(
        Object.assign(new Error("Content entity not found"), {
          httpStatus: 404,
        }),
      );
    }

    const libraryEntryId = yield* sharing.getUserLibraryEntryIdForContentId({
      userId,
      contentEntityId: contentEntity.id,
    });
    if (!libraryEntryId) {
      return yield* Effect.fail(
        Object.assign(new Error("User library entry not found"), {
          httpStatus: 404,
        }),
      );
    }

    const readOwnedLink =
      sharing.getOwnedPublicSharedLibraryEntryResourceByContentId({
        ownerUserId: userId,
        contentEntityId: contentEntity.id,
      });
    const createLink = Effect.gen(function* () {
      const publicToken = yield* attemptSync(() => generateSecretToken(crypto));
      const publicTokenHash = yield* attempt(() =>
        hashSecretToken(crypto, publicToken),
      );
      return yield* write(() =>
        sharing.createSharedResource({
          owner_user_id: userId,
          resource_type: DEFAULT_SHARED_LIBRARY_ENTRY_RESOURCE_TYPE,
          resource_id: contentEntity.id,
          external_id: contentEntity.external_id?.trim() || null,
          access_mode: input.accessMode,
          public_token: publicToken,
          public_token_hash: publicTokenHash,
          metadata: {},
        }),
      );
    });

    const sharedResource =
      (yield* readOwnedLink) ??
      (yield* createLink.pipe(
        // Another request can store the link first. Both then use that link.
        Effect.catchIf(isDuplicateSharedResourceError, (error) =>
          readOwnedLink.pipe(
            Effect.flatMap((link) =>
              link ? Effect.succeed(link) : Effect.fail(error),
            ),
          ),
        ),
      ));

    return toLibraryLinkItem({
      sharedResource,
      libraryEntryId,
      contentEntity,
    });
  });
}

function ensureContentEntityForShare({
  sharing,
  saveContentEntity,
  ...params
}: {
  input: EnsureSharedLibraryEntryLinkInput;
  contentId: string;
  userId: string;
  sharing: Pick<SharingStorageInterface, "getShareableContentEntityById">;
  saveContentEntity: SaveContentEntity;
}): Effect.Effect<string, unknown> {
  return Effect.gen(function* () {
    const existingContentEntity = yield* sharing.getShareableContentEntityById({
      ownerUserId: params.userId,
      contentEntityId: params.contentId,
    });
    if (existingContentEntity) {
      return existingContentEntity.id;
    }

    const { unsavedContent } = params.input;
    if (!unsavedContent) {
      return params.contentId;
    }

    const saved = yield* write(() =>
      saveContentEntity({
        data: {
          ...unsavedContent.entity,
          id:
            typeof unsavedContent.entity.id === "string"
              ? unsavedContent.entity.id
              : params.contentId,
        },
        ...(unsavedContent.skipFetchHydration
          ? { skipFetchHydration: true }
          : {}),
      }),
    );

    return saved.entity.id;
  });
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
