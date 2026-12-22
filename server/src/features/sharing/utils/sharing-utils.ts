import { isPersistedContentEntityType } from "@app/common/features/page-interactions/types";
import type {
  ResolveSharedInviteOutput,
  SharedResourceAccessMode,
  SharedResourceGrantRole,
  SharedLibraryEntryContentType,
  SharedResourceType,
  SharedSearchScopeDefinition,
} from "@app/common/features/sharing/types";
import { hashSecretToken } from "@app/common/utils/secret-token";
import type { FunctionHandlerDeps } from "~/features/core/handlers/types";
import { normalizeSharedLibraryEntryContentType } from "./sharing-utils-helpers";
import type {
  SharedResourceGrantRow,
  SharedResourceRow,
} from "./sharing-helpers";
import {
  assertSharedLibraryEntryResource,
  assertSharedSearchResource,
  assertSharedViewResource,
  assertSupportedSharedResource,
} from "./shared-resource-assertions";

type PublicSharedInviteOutput = Extract<
  ResolveSharedInviteOutput,
  { kind: "public_resource" }
>;

export type PublicSharedAccessContext =
  | {
      mode: "public_shared";
      sharedResourceId: string;
      ownerUserId: string;
      resourceType: "search_scope";
      searchDefinition: SharedSearchScopeDefinition;
    }
  | {
      mode: "public_shared";
      sharedResourceId: string;
      ownerUserId: string;
      resourceType: "library_entry";
      rootContentEntityId: string;
      contentType: SharedLibraryEntryContentType;
    }
  | {
      mode: "public_shared";
      sharedResourceId: string;
      ownerUserId: string;
      resourceType: "view";
      viewId: string;
    };

export function normalizeInviteEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function normalizeInviteEmails(emails?: string[]): string[] {
  if (!emails?.length) {
    return [];
  }

  return [...new Set(emails.map(normalizeInviteEmail).filter(Boolean))];
}

type PublicSharedResourceDeps = {
  storage: Pick<FunctionHandlerDeps["storage"], "sharing">;
  services: Pick<FunctionHandlerDeps["services"], "crypto">;
};

export type SharedAccessDeps = PublicSharedResourceDeps &
  Pick<FunctionHandlerDeps, "userId">;

async function resolvePublicSharedResourceByToken(params: {
  publicToken: string;
  deps: PublicSharedResourceDeps;
}): Promise<
  SharedResourceRow & {
    resource_type: SharedResourceType;
    access_mode: "public_link" | "public_link_contribute";
  }
> {
  const tokenHash = await hashSecretToken(
    params.deps.services.crypto,
    params.publicToken,
  );
  const sharedResource =
    await params.deps.storage.sharing.getSharedResourceByPublicTokenHash(
      tokenHash,
    );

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

  return sharedResource as SharedResourceRow & {
    resource_type: SharedResourceType;
    access_mode: "public_link" | "public_link_contribute";
  };
}

export async function createMissingPublicSharedGrantForRequester(params: {
  deps: Pick<PublicSharedResourceDeps, "storage"> &
    Pick<FunctionHandlerDeps, "userId">;
  sharedResource: SharedResourceRow;
}): Promise<SharedResourceGrantRow | null> {
  if (!params.deps.userId) {
    return null;
  }

  const existingGrant =
    await params.deps.storage.sharing.getSharedResourceGrant({
      sharedResourceId: params.sharedResource.id,
      granteeUserId: params.deps.userId,
    });
  const isContributingView =
    params.sharedResource.resource_type === "view" &&
    params.sharedResource.access_mode === "public_link_contribute";
  if (
    existingGrant &&
    isContributingView &&
    existingGrant.role === "viewer" &&
    existingGrant.revoked_at === null
  ) {
    await params.deps.storage.sharing.promoteActiveSharedResourceGrant({
      sharedResourceId: params.sharedResource.id,
      granteeUserId: params.deps.userId,
    });
    return params.deps.storage.sharing.getSharedResourceGrant({
      sharedResourceId: params.sharedResource.id,
      granteeUserId: params.deps.userId,
    });
  }
  if (existingGrant) {
    return existingGrant;
  }

  const accessMode = params.sharedResource.access_mode;
  if (accessMode !== "public_link" && accessMode !== "public_link_contribute") {
    return null;
  }

  await params.deps.storage.sharing.createSharedResourceGrantIfMissing({
    sharedResourceId: params.sharedResource.id,
    granteeUserId: params.deps.userId,
    role: isContributingView ? "writer" : DEFAULT_SHARED_RESOURCE_GRANT_ROLE,
  });

  return params.deps.storage.sharing.getSharedResourceGrant({
    sharedResourceId: params.sharedResource.id,
    granteeUserId: params.deps.userId,
  });
}

export async function ensurePublicSharedGrantForToken(params: {
  publicToken?: string;
  deps: FunctionHandlerDeps;
}): Promise<SharedResourceGrantRow | null> {
  const publicToken = params.publicToken?.trim();
  if (!publicToken) {
    throw new Error("A valid public link token is required");
  }

  const sharedResource = await resolvePublicSharedResourceByToken({
    deps: params.deps,
    publicToken,
  });

  return createMissingPublicSharedGrantForRequester({
    deps: params.deps,
    sharedResource,
  });
}

export async function resolvePublicSharedInvite(params: {
  publicToken: string;
  deps: FunctionHandlerDeps;
  createGrantForRequester?: boolean;
}): Promise<PublicSharedInviteOutput | null> {
  const publicToken = params.publicToken.trim();
  if (!publicToken) {
    throw new Error("A valid public link token is required");
  }

  const tokenHash = await hashSecretToken(
    params.deps.services.crypto,
    publicToken,
  );
  const sharedResource =
    await params.deps.storage.sharing.getSharedResourceByPublicTokenHash(
      tokenHash,
    );

  if (!sharedResource) {
    return null;
  }

  if (
    !sharedResource.public_token_hash ||
    sharedResource.public_token_hash !== tokenHash ||
    (sharedResource.access_mode !== "public_link" &&
      sharedResource.access_mode !== "public_link_contribute")
  ) {
    throw new Error("Invalid shared invite key");
  }
  const accessMode = sharedResource.access_mode as Extract<
    SharedResourceAccessMode,
    "public_link" | "public_link_contribute"
  >;

  if (params.createGrantForRequester) {
    await createMissingPublicSharedGrantForRequester({
      deps: params.deps,
      sharedResource,
    });
  }

  if (sharedResource.resource_type === "search_scope") {
    return {
      kind: "public_resource",
      resourceType: "search_scope",
      sharedResourceId: sharedResource.id,
      accessMode,
    };
  }

  if (sharedResource.resource_type === "view") {
    if (!sharedResource.view_id) {
      throw new Error("Shared view is missing its resource anchor");
    }

    return {
      kind: "public_resource",
      resourceType: "view",
      sharedResourceId: sharedResource.id,
      accessMode,
      viewId: sharedResource.view_id,
    };
  }

  if (sharedResource.resource_type !== "library_entry") {
    throw new Error("Unsupported shared resource type");
  }

  if (!sharedResource.resource_id) {
    throw new Error("Shared library entry not found");
  }

  const contentEntity =
    await params.deps.storage.sharing.getShareableContentEntityById({
      ownerUserId: sharedResource.owner_user_id,
      contentEntityId: sharedResource.resource_id,
    });

  if (!contentEntity) {
    throw new Error("Shared library entry not found");
  }

  if (!isPersistedContentEntityType(contentEntity.content_type)) {
    throw new Error("Unsupported shared library entry content type");
  }

  const libraryEntryId =
    await params.deps.storage.sharing.getUserLibraryEntryIdForContentId({
      userId: sharedResource.owner_user_id,
      contentEntityId: contentEntity.id,
    });
  if (!libraryEntryId) {
    throw new Error("Shared library entry not found");
  }

  return {
    kind: "public_resource",
    resourceType: "library_entry",
    sharedResourceId: sharedResource.id,
    accessMode,
    libraryEntryId,
    contentId: contentEntity.id,
    contentType: contentEntity.content_type,
  };
}

export async function resolvePublicSharedAccessContext(params: {
  publicToken?: string;
  deps: SharedAccessDeps;
}): Promise<PublicSharedAccessContext> {
  const publicToken = params.publicToken?.trim();
  if (!publicToken) {
    throw new Error("A valid public link token is required");
  }

  const sharedResource = await resolvePublicSharedResourceByToken({
    deps: params.deps,
    publicToken,
  });
  await createMissingPublicSharedGrantForRequester({
    deps: params.deps,
    sharedResource,
  });

  if (sharedResource.resource_type === "search_scope") {
    assertSharedSearchResource(sharedResource);
    return {
      mode: "public_shared",
      sharedResourceId: sharedResource.id,
      ownerUserId: sharedResource.owner_user_id,
      resourceType: "search_scope",
      searchDefinition: sharedResource.metadata,
    };
  }

  if (sharedResource.resource_type === "view") {
    assertSharedViewResource(sharedResource);
    return {
      mode: "public_shared",
      sharedResourceId: sharedResource.id,
      ownerUserId: sharedResource.owner_user_id,
      resourceType: "view",
      viewId: sharedResource.view_id,
    };
  }

  assertSharedLibraryEntryResource(sharedResource);
  const contentEntity =
    await params.deps.storage.sharing.getShareableContentEntityById({
      ownerUserId: sharedResource.owner_user_id,
      contentEntityId: sharedResource.resource_id,
    });

  if (!contentEntity) {
    throw new Error("Shared library entry not found");
  }

  return {
    mode: "public_shared",
    sharedResourceId: sharedResource.id,
    ownerUserId: sharedResource.owner_user_id,
    resourceType: "library_entry",
    rootContentEntityId: contentEntity.id,
    contentType: normalizeSharedLibraryEntryContentType(
      contentEntity.content_type,
    ),
  };
}

export async function isContentIdWithinSharedLibraryEntryReadScope(params: {
  deps: Pick<PublicSharedResourceDeps, "storage">;
  rootContentEntityId: string;
  rootContentType: string;
  requestedContentId: string;
}): Promise<boolean> {
  if (params.requestedContentId === params.rootContentEntityId) {
    return true;
  }

  if (params.rootContentType !== "chatThread") {
    return false;
  }

  const referenceContentIds =
    await params.deps.storage.sharing.getContentEntityReferenceContentIds({
      contentEntityId: params.rootContentEntityId,
    });

  return referenceContentIds.includes(params.requestedContentId);
}

export const DEFAULT_SHARED_RESOURCE_TYPE: SharedResourceType = "search_scope";
export const DEFAULT_SHARED_RESOURCE_GRANT_ROLE: SharedResourceGrantRole =
  "viewer";
export const PUBLIC_SHARED_RESOURCE_CONTRIBUTE_GRANT_ROLE: SharedResourceGrantRole =
  "writer";
