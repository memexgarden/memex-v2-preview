import { runBoundaryEffect } from "~/features/core/utils/boundary-effect";
import type { SearchContentInput } from "@app/common/features/cloud-functions/services/types";
import type {
  ExecuteSharedSearchInput,
  GetSharedResourceInput,
  GetSharedSearchScopeInput,
  SharedResourceAccessMode,
  SharedLibraryEntryContentType,
  SharedResourceType,
  SharedSearchScopeDefinition,
} from "@app/common/features/sharing/types";
import { hashSecretToken } from "@app/common/features/core/utils/secret-token";

import { normalizeSharedLibraryEntryContentType } from "./sharing-utils-helpers";
import { createMissingPublicSharedGrantForRequester } from "./sharing-utils";
import {
  assertSharedLibraryEntryResource,
  assertSharedSearchResource,
  assertSupportedSharedResource,
} from "./shared-resource-assertions";
import { buildSharedSearchInput } from "./shared-search-definition";
import type {
  SharedResourceRow,
  SharedResourceGrantRow,
  SharedAccessDeps,
} from "../types";

type SharedLibraryEntryRow = {
  id: string;
  content_id: string;
  content_type: string;
};

async function loadActiveGrant(params: {
  deps: SharedAccessDeps;
  sharedResourceId: string;
  granteeUserId: string;
}): Promise<SharedResourceGrantRow | null> {
  return runBoundaryEffect(
    params.deps.storage.sharing.getActiveGrant({
      sharedResourceId: params.sharedResourceId,
      granteeUserId: params.granteeUserId,
    }),
  );
}

async function authorizeSharedResourceAccess(params: {
  deps: SharedAccessDeps;
  sharedResource: SharedResourceRow;
  token?: string;
  allowPublicLibraryEntryRoute?: boolean;
}): Promise<void> {
  const { deps, sharedResource, token } = params;

  const requireActiveGrant = async (): Promise<void> => {
    if (!deps.userId) {
      throw new Error("Authentication required for this shared search");
    }
    if (deps.userId === sharedResource.owner_user_id) {
      return;
    }

    const grant = await loadActiveGrant({
      deps,
      sharedResourceId: sharedResource.id,
      granteeUserId: deps.userId,
    });

    if (!grant) {
      throw new Error("Shared search access not granted");
    }

    return;
  };

  if (sharedResource.access_mode === "granted") {
    await requireActiveGrant();
    return;
  }

  if (params.allowPublicLibraryEntryRoute) {
    await createMissingPublicSharedGrantForRequester({
      deps,
      sharedResource,
    });
    return;
  }

  if (!token) {
    await requireActiveGrant();
    return;
  }

  const tokenHash = await hashSecretToken(deps.services.crypto, token);
  if (
    !sharedResource.public_token_hash ||
    tokenHash !== sharedResource.public_token_hash
  ) {
    throw new Error("Invalid shared search token");
  }

  await createMissingPublicSharedGrantForRequester({
    deps,
    sharedResource,
  });
}

export async function resolveSharedResourceAccess(params: {
  input: GetSharedResourceInput;
  deps: SharedAccessDeps;
}): Promise<{
  sharedResource: SharedResourceRow & {
    resource_type: SharedResourceType;
    access_mode: SharedResourceAccessMode;
  };
  ownerUserId: string;
}> {
  let sharedResource: SharedResourceRow | null = null;

  if (params.input.sharedResourceId) {
    sharedResource = await runBoundaryEffect(
      params.deps.storage.sharing.getSharedResourceById(
        params.input.sharedResourceId,
      ),
    );
  } else if (params.input.token) {
    const tokenHash = await hashSecretToken(
      params.deps.services.crypto,
      params.input.token,
    );
    sharedResource = await runBoundaryEffect(
      params.deps.storage.sharing.getSharedResourceByPublicTokenHash(tokenHash),
    );
  } else if (params.input.libraryEntryId) {
    sharedResource =
      await params.deps.storage.sharing.getPublicSharedLibraryEntryResourceByLibraryEntryId(
        params.input.libraryEntryId,
      );
  } else {
    throw new Error(
      "A shared resource identifier, library entry, or token is required",
    );
  }

  if (!sharedResource) {
    if (params.input.token && !params.input.sharedResourceId) {
      throw new Error("Invalid shared resource token");
    }
    throw new Error("Shared resource not found");
  }

  assertSupportedSharedResource(sharedResource);
  await authorizeSharedResourceAccess({
    deps: params.deps,
    sharedResource,
    token: params.input.token,
    allowPublicLibraryEntryRoute:
      params.input.libraryEntryId != null &&
      params.input.sharedResourceId == null &&
      params.input.token == null,
  });

  return {
    sharedResource,
    ownerUserId: sharedResource.owner_user_id,
  };
}

export async function resolveSharedSearchAccess(params: {
  input: ExecuteSharedSearchInput | GetSharedSearchScopeInput;
  deps: SharedAccessDeps;
}): Promise<{
  sharedResource: SharedResourceRow & {
    resource_type: "search_scope";
    access_mode: SharedResourceAccessMode;
    metadata: SharedSearchScopeDefinition;
  };
  searchInput: SearchContentInput;
  ownerUserId: string;
}> {
  const { sharedResource, ownerUserId } = await resolveSharedResourceAccess({
    input: params.input,
    deps: params.deps,
  });
  assertSharedSearchResource(sharedResource);

  return {
    sharedResource,
    ownerUserId,
    searchInput: buildSharedSearchInput({
      definition: sharedResource.metadata,
      refinement:
        "refinement" in params.input ? params.input.refinement : undefined,
    }),
  };
}

export async function resolveSharedLibraryEntryAccess(params: {
  input: GetSharedResourceInput;
  deps: SharedAccessDeps;
}): Promise<{
  sharedResource: SharedResourceRow & {
    resource_type: "library_entry";
    access_mode: SharedResourceAccessMode;
    resource_id: string;
  };
  ownerUserId: string;
  ownerLibraryEntryId: string;
  libraryEntry: SharedLibraryEntryRow;
  contentType: SharedLibraryEntryContentType;
}> {
  const { sharedResource, ownerUserId } = await resolveSharedResourceAccess({
    input: params.input,
    deps: params.deps,
  });
  assertSharedLibraryEntryResource(sharedResource);

  const contentEntity = await runBoundaryEffect(
    params.deps.storage.sharing.getShareableContentEntityById({
      ownerUserId,
      contentEntityId: sharedResource.resource_id,
    }),
  );

  if (!contentEntity) {
    throw new Error("Shared library entry not found");
  }

  const contentType = normalizeSharedLibraryEntryContentType(
    contentEntity.content_type,
  );
  const ownerLibraryEntryId = await runBoundaryEffect(
    params.deps.storage.sharing.getUserLibraryEntryIdForContentId({
      userId: ownerUserId,
      contentEntityId: contentEntity.id,
    }),
  );
  if (!ownerLibraryEntryId) {
    throw new Error("Shared library entry not found");
  }
  const libraryEntry: SharedLibraryEntryRow = {
    id: ownerLibraryEntryId,
    content_id: contentEntity.id,
    content_type: contentEntity.content_type,
  };

  return {
    sharedResource,
    ownerUserId,
    ownerLibraryEntryId,
    libraryEntry,
    contentType,
  };
}
