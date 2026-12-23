import { Effect } from "effect";
import type { GetPdfViewerSourceOutput } from "@app/common/features/page-interactions/handlers/types";
import { isPublicSharedResourceAccessMode } from "../../core/utils/sharing-access";
import type { BackendStorageModules } from "../../core/types";
import type { PdfViewerSourceOperation } from "./types";
import { Logic } from "@app/common/features/core/logic/logic";

const PDF_SOURCE_SIGNED_URL_TTL_SECONDS = 10 * 60;

function read<A>(request: (signal: AbortSignal) => Promise<A>) {
  return Effect.tryPromise({ try: request, catch: (error) => error });
}

function resolvePdfViewerSourceReadContext(
  params: PdfViewerSourceOperation,
  sharing: BackendStorageModules["sharing"],
) {
  return Effect.gen(function* () {
    const contentId = params.input.contentId?.trim();
    if (!contentId) {
      return yield* Effect.fail(new Error("contentId is required"));
    }

    const sharedResourceId = params.input.sharedResourceId?.trim();
    const publicToken = params.input.publicToken?.trim();
    if (publicToken) {
      const sharedAccess = yield* read(() =>
        params.resolvePublicSharedAccessContext(publicToken),
      );
      if (sharedAccess.resourceType !== "library_entry") {
        return yield* Effect.fail(
          new Error("Public token is not valid for PDF source access"),
        );
      }
      if (
        sharedResourceId &&
        sharedResourceId !== sharedAccess.sharedResourceId
      ) {
        return yield* Effect.fail(
          new Error("Requested content is outside the shared scope"),
        );
      }
      if (
        !(yield* read(() =>
          params.isContentIdWithinSharedLibraryEntryReadScope({
            rootContentEntityId: sharedAccess.rootContentEntityId,
            rootContentType: sharedAccess.contentType,
            requestedContentId: contentId,
          }),
        ))
      ) {
        return yield* Effect.fail(
          new Error("Requested content is outside the shared scope"),
        );
      }

      return {
        contentId,
        userId: sharedAccess.ownerUserId,
      };
    }

    if (sharedResourceId) {
      const sharedResource = yield* read(() =>
        sharing.getSharedResourceById(sharedResourceId),
      );
      if (
        !sharedResource ||
        sharedResource.resource_type !== "library_entry" ||
        typeof sharedResource.resource_id !== "string"
      ) {
        return yield* Effect.fail(new Error("Shared library entry not found"));
      }

      const resourceId = sharedResource.resource_id;
      const userId = params.userId;
      const isOwner = sharedResource.owner_user_id === userId;
      const activeGrant =
        !userId || isOwner
          ? null
          : yield* read(() =>
              sharing.getActiveGrant({
                sharedResourceId,
                granteeUserId: userId,
              }),
            );
      if (
        !isOwner &&
        !activeGrant &&
        !isPublicSharedResourceAccessMode(sharedResource.access_mode)
      ) {
        return yield* Effect.fail(new Error("Shared library entry not found"));
      }
      const contentEntity = yield* read(() =>
        sharing.getShareableContentEntityById({
          ownerUserId: sharedResource.owner_user_id,
          contentEntityId: resourceId,
        }),
      );
      if (
        !contentEntity ||
        !(yield* read(() =>
          params.isContentIdWithinSharedLibraryEntryReadScope({
            rootContentEntityId: contentEntity.id,
            rootContentType: contentEntity.content_type,
            requestedContentId: contentId,
          }),
        ))
      ) {
        return yield* Effect.fail(
          new Error("Requested content is outside the shared scope"),
        );
      }

      return {
        contentId,
        userId: sharedResource.owner_user_id,
      };
    }

    if (!params.userId) {
      return yield* Effect.fail(new Error("User ID is required"));
    }

    return {
      contentId,
      userId: params.userId,
    };
  });
}

type GetPdfViewerSourceLogicDeps = {
  storage: Pick<
    BackendStorageModules,
    "pageInteractions" | "pageInteractionObjects" | "sharing"
  >;
  sourceStorageBucket: string;
};

export class GetPdfViewerSourceLogic extends Logic<
  GetPdfViewerSourceLogicDeps,
  Record<string, never>
> {
  constructor(deps: GetPdfViewerSourceLogicDeps) {
    super({ deps, initialState: {} });
  }

  execute(
    params: PdfViewerSourceOperation,
  ): Effect.Effect<GetPdfViewerSourceOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const readContext = yield* resolvePdfViewerSourceReadContext(
        params,
        this.deps.storage.sharing,
      );

      const [entity] = yield* read(() =>
        this.deps.storage.pageInteractions.getContentEntitiesByIds(
          [readContext.contentId],
          { user_id: readContext.userId },
        ),
      );

      if (!entity || entity.type !== "pdf") {
        return { sourceUrl: null };
      }

      const resolvedContentEntityId = entity.id;

      const latestSourceStoragePath = yield* read((signal) =>
        this.deps.storage.pageInteractions.getLatestPdfIngestionSourcePath(
          resolvedContentEntityId,
          signal,
        ),
      );

      const storagePath =
        latestSourceStoragePath ??
        `${resolvedContentEntityId}/${resolvedContentEntityId}.pdf`;
      const signedUrl = yield* read((signal) =>
        this.deps.storage.pageInteractionObjects.createSignedUrl({
          signal,
          bucket: this.deps.sourceStorageBucket,
          path: storagePath.trim(),
          expiresIn: PDF_SOURCE_SIGNED_URL_TTL_SECONDS,
        }),
      );
      if (!signedUrl) {
        return { sourceUrl: null };
      }

      return { sourceUrl: params.getPublicStorageUrl(signedUrl) };
    });
  }
}
