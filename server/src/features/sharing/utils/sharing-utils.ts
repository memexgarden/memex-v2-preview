import { Effect } from "effect";
import { attemptSync } from "~/features/core/utils/attempt";
import { readEffect } from "~/features/core/utils/read-effect";
import { isPersistedContentEntityType } from "@app/common/features/page-interactions/types";
import type {
  ResolveSharedInviteOutput,
  SharedResourceAccessMode,
  SharedResourceGrantRole,
  SharedResourceType,
} from "@app/common/features/sharing/types";
import { hashSecretToken } from "@app/common/features/core/utils/secret-token";
import type { FunctionHandlerDeps } from "~/features/core/handlers/types";
import { normalizeSharedLibraryEntryContentType } from "./sharing-utils-helpers";
import {
  assertSharedLibraryEntryResource,
  assertSharedSearchResource,
  assertSharedViewResource,
  assertSupportedSharedResource,
} from "./shared-resource-assertions";
import type {
  SharedResourceRow,
  SharedResourceGrantRow,
  PublicSharedResourceDeps,
  SharedAccessDeps,
  PublicSharedAccessContext,
} from "../types";
import { SharedInviteError } from "./shared-invite-error";

type PublicSharedInviteOutput = Extract<
  ResolveSharedInviteOutput,
  { kind: "public_resource" }
>;

export function normalizeInviteEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function normalizeInviteEmails(emails?: string[]): string[] {
  if (!emails?.length) {
    return [];
  }

  return [...new Set(emails.map(normalizeInviteEmail).filter(Boolean))];
}

type PublicSharedResourceRow = SharedResourceRow & {
  resource_type: SharedResourceType;
  access_mode: "public_link" | "public_link_contribute";
};

function assertPublicSharedResource(
  sharedResource: SharedResourceRow | null,
  tokenHash: string,
): PublicSharedResourceRow {
  if (!sharedResource) {
    throw new Error("Invalid shared resource token");
  }

  assertSupportedSharedResource(sharedResource);
  if (
    sharedResource.access_mode !== "public_link" &&
    sharedResource.access_mode !== "public_link_contribute"
  ) {
    throw new Error("A valid public link token is required");
  }

  if (
    !sharedResource.public_token_hash ||
    sharedResource.public_token_hash !== tokenHash
  ) {
    throw new Error("Invalid shared resource token");
  }

  return sharedResource as PublicSharedResourceRow;
}

/**
 * Resolves a public link and stores the missing grant of the requester. The
 * first open of a link stores the grant also when the requester leaves.
 */
function openPublicSharedResource({
  deps,
  ...params
}: {
  publicToken?: string;
  deps: SharedAccessDeps;
}): Effect.Effect<
  {
    sharedResource: PublicSharedResourceRow;
    grant: SharedResourceGrantRow | null;
  },
  unknown
> {
  return Effect.gen(function* () {
    const publicToken = params.publicToken?.trim();
    if (!publicToken) {
      return yield* Effect.fail(
        new Error("A valid public link token is required"),
      );
    }

    const tokenHash = yield* readEffect(() =>
      hashSecretToken(deps.services.crypto, publicToken),
    );
    const found =
      yield* deps.storage.sharing.getSharedResourceByPublicTokenHash(tokenHash);
    const sharedResource = yield* attemptSync(() =>
      assertPublicSharedResource(found, tokenHash),
    );
    const grant = yield* createMissingPublicSharedGrantForRequester({
      deps,
      sharedResource,
    });
    return { sharedResource, grant };
  }).pipe(Effect.uninterruptible);
}

/** Stops between its steps with the request. A started write finishes. */
export function createMissingPublicSharedGrantForRequester({
  deps,
  sharedResource,
}: {
  deps: Pick<PublicSharedResourceDeps, "storage"> &
    Pick<FunctionHandlerDeps, "userId">;
  sharedResource: SharedResourceRow;
}): Effect.Effect<SharedResourceGrantRow | null, unknown> {
  return Effect.gen(function* () {
    if (!deps.userId) {
      return null;
    }
    const { sharing } = deps.storage;
    const requester = {
      sharedResourceId: sharedResource.id,
      granteeUserId: deps.userId,
    };

    const existingGrant = yield* sharing.getSharedResourceGrant(requester);
    const isContributingView =
      sharedResource.resource_type === "view" &&
      sharedResource.access_mode === "public_link_contribute";
    if (
      existingGrant &&
      isContributingView &&
      existingGrant.role === "viewer" &&
      existingGrant.revoked_at === null
    ) {
      yield* sharing.promoteActiveSharedResourceGrant(requester);
      return yield* sharing.getSharedResourceGrant(requester);
    }
    if (existingGrant) {
      return existingGrant;
    }

    const accessMode = sharedResource.access_mode;
    if (
      accessMode !== "public_link" &&
      accessMode !== "public_link_contribute"
    ) {
      return null;
    }

    yield* sharing.createSharedResourceGrantIfMissing({
      ...requester,
      role: isContributingView ? "writer" : DEFAULT_SHARED_RESOURCE_GRANT_ROLE,
    });
    return yield* sharing.getSharedResourceGrant(requester);
  });
}

export function ensurePublicSharedGrantForToken(params: {
  publicToken?: string;
  deps: SharedAccessDeps;
}): Effect.Effect<SharedResourceGrantRow | null, unknown> {
  return openPublicSharedResource(params).pipe(
    Effect.map(({ grant }) => grant),
  );
}

export function resolvePublicSharedInvite({
  deps,
  createGrantForRequester,
  ...params
}: {
  publicToken: string;
  deps: FunctionHandlerDeps;
  createGrantForRequester?: boolean;
}): Effect.Effect<PublicSharedInviteOutput | null, unknown> {
  return Effect.gen(function* () {
    const { sharing } = deps.storage;
    const publicToken = params.publicToken.trim();
    if (!publicToken) {
      return yield* Effect.fail(
        new Error("A valid public link token is required"),
      );
    }

    const tokenHash = yield* readEffect(() =>
      hashSecretToken(deps.services.crypto, publicToken),
    );
    const sharedResource =
      yield* sharing.getSharedResourceByPublicTokenHash(tokenHash);
    if (!sharedResource) {
      return null;
    }

    const accessMode = sharedResource.access_mode;
    if (
      !sharedResource.public_token_hash ||
      sharedResource.public_token_hash !== tokenHash ||
      (accessMode !== "public_link" && accessMode !== "public_link_contribute")
    ) {
      return yield* Effect.fail(new Error("Invalid shared invite key"));
    }

    if (createGrantForRequester) {
      yield* createMissingPublicSharedGrantForRequester({
        deps,
        sharedResource,
      });
    }

    const opened = {
      kind: "public_resource" as const,
      sharedResourceId: sharedResource.id,
      accessMode,
    };
    if (sharedResource.resource_type === "search_scope") {
      return { ...opened, resourceType: "search_scope" as const };
    }

    if (sharedResource.resource_type === "view") {
      if (!sharedResource.view_id) {
        return yield* Effect.fail(
          new Error("Shared view is missing its resource anchor"),
        );
      }
      return {
        ...opened,
        resourceType: "view" as const,
        viewId: sharedResource.view_id,
      };
    }

    if (sharedResource.resource_type !== "library_entry") {
      return yield* Effect.fail(new Error("Unsupported shared resource type"));
    }
    if (!sharedResource.resource_id) {
      return yield* Effect.fail(new Error("Shared library entry not found"));
    }

    const contentEntity = yield* sharing.getShareableContentEntityById({
      ownerUserId: sharedResource.owner_user_id,
      contentEntityId: sharedResource.resource_id,
    });
    if (!contentEntity) {
      return yield* Effect.fail(new Error("Shared library entry not found"));
    }
    if (!isPersistedContentEntityType(contentEntity.content_type)) {
      return yield* Effect.fail(
        new Error("Unsupported shared library entry content type"),
      );
    }

    const libraryEntryId = yield* sharing.getUserLibraryEntryIdForContentId({
      userId: sharedResource.owner_user_id,
      contentEntityId: contentEntity.id,
    });
    if (!libraryEntryId) {
      return yield* Effect.fail(new Error("Shared library entry not found"));
    }

    return {
      ...opened,
      resourceType: "library_entry" as const,
      libraryEntryId,
      contentId: contentEntity.id,
      contentType: contentEntity.content_type,
    };
  });
}

/** Opens a public link for the account of the request. */
export function claimPublicSharedInvite(params: {
  publicToken: string;
  deps: FunctionHandlerDeps;
}): Effect.Effect<PublicSharedInviteOutput, unknown> {
  return resolvePublicSharedInvite({
    ...params,
    createGrantForRequester: true,
  }).pipe(
    Effect.flatMap((invite) =>
      invite
        ? Effect.succeed(invite)
        : Effect.fail(new SharedInviteError("SHARED_INVITE_NOT_FOUND")),
    ),
  );
}

export function resolvePublicSharedAccessContext(params: {
  publicToken?: string;
  deps: SharedAccessDeps;
}): Effect.Effect<PublicSharedAccessContext, unknown> {
  return Effect.gen(function* () {
    const { sharedResource } = yield* openPublicSharedResource(params);
    const access = {
      mode: "public_shared" as const,
      sharedResourceId: sharedResource.id,
      ownerUserId: sharedResource.owner_user_id,
    };
    const anchor = yield* attemptSync(() => readAccessAnchor(sharedResource));
    if (anchor.resourceType !== "library_entry") {
      return { ...access, ...anchor };
    }

    const contentEntity =
      yield* params.deps.storage.sharing.getShareableContentEntityById({
        ownerUserId: sharedResource.owner_user_id,
        contentEntityId: anchor.contentEntityId,
      });
    if (!contentEntity) {
      return yield* Effect.fail(new Error("Shared library entry not found"));
    }

    return {
      ...access,
      resourceType: "library_entry" as const,
      rootContentEntityId: contentEntity.id,
      contentType: normalizeSharedLibraryEntryContentType(
        contentEntity.content_type,
      ),
    };
  });
}

/** The row that a shared resource gives access to. */
function readAccessAnchor(sharedResource: PublicSharedResourceRow) {
  if (sharedResource.resource_type === "search_scope") {
    assertSharedSearchResource(sharedResource);
    return {
      resourceType: "search_scope" as const,
      searchDefinition: sharedResource.metadata,
    };
  }

  if (sharedResource.resource_type === "view") {
    assertSharedViewResource(sharedResource);
    return { resourceType: "view" as const, viewId: sharedResource.view_id };
  }

  assertSharedLibraryEntryResource(sharedResource);
  return {
    resourceType: "library_entry" as const,
    contentEntityId: sharedResource.resource_id,
  };
}

export function isContentIdWithinSharedLibraryEntryReadScope(params: {
  deps: Pick<PublicSharedResourceDeps, "storage">;
  rootContentEntityId: string;
  rootContentType: string;
  requestedContentId: string;
}): Effect.Effect<boolean, unknown> {
  return Effect.gen(function* () {
    if (params.requestedContentId === params.rootContentEntityId) {
      return true;
    }

    if (params.rootContentType !== "chatThread") {
      return false;
    }

    const referenceContentIds =
      yield* params.deps.storage.sharing.getContentEntityReferenceContentIds({
        contentEntityId: params.rootContentEntityId,
      });

    return referenceContentIds.includes(params.requestedContentId);
  });
}

export const DEFAULT_SHARED_RESOURCE_TYPE: SharedResourceType = "search_scope";
export const DEFAULT_SHARED_RESOURCE_GRANT_ROLE: SharedResourceGrantRole =
  "viewer";
