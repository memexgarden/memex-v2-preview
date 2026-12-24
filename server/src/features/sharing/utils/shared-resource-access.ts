import { Effect } from "effect";
import { runBoundaryEffect } from "~/features/core/utils/boundary-effect";
import { readEffect } from "~/features/core/utils/read-effect";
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
import type { SharedResourceRow, SharedAccessDeps } from "../types";

type SharedLibraryEntryRow = {
  id: string;
  content_id: string;
  content_type: string;
};

const attempt = <A>(run: () => A): Effect.Effect<A, unknown> =>
  Effect.try({ try: run, catch: (error) => error });

function authorizeSharedResourceAccess(params: {
  deps: SharedAccessDeps;
  sharedResource: SharedResourceRow;
  token?: string;
  allowPublicLibraryEntryRoute?: boolean;
}): Effect.Effect<void, unknown> {
  const { deps, sharedResource, token } = params;

  const requireActiveGrant = Effect.gen(function* () {
    if (!deps.userId) {
      return yield* Effect.fail(
        new Error("Authentication required for this shared search"),
      );
    }
    if (deps.userId === sharedResource.owner_user_id) {
      return;
    }

    const grant = yield* deps.storage.sharing.getActiveGrant({
      sharedResourceId: sharedResource.id,
      granteeUserId: deps.userId,
    });

    if (!grant) {
      return yield* Effect.fail(new Error("Shared search access not granted"));
    }
  });

  // A grant that has started finishes and reports its failure.
  const createMissingGrant = Effect.uninterruptible(
    Effect.tryPromise({
      try: () =>
        createMissingPublicSharedGrantForRequester({ deps, sharedResource }),
      catch: (error) => error,
    }),
  );

  return Effect.gen(function* () {
    if (sharedResource.access_mode === "granted") {
      return yield* requireActiveGrant;
    }

    if (params.allowPublicLibraryEntryRoute) {
      yield* createMissingGrant;
      return;
    }

    if (!token) {
      return yield* requireActiveGrant;
    }

    const tokenHash = yield* readEffect(() =>
      hashSecretToken(deps.services.crypto, token),
    );
    if (
      !sharedResource.public_token_hash ||
      tokenHash !== sharedResource.public_token_hash
    ) {
      return yield* Effect.fail(new Error("Invalid shared search token"));
    }

    yield* createMissingGrant;
  });
}

function findSharedResource(params: {
  input: GetSharedResourceInput;
  deps: SharedAccessDeps;
}): Effect.Effect<SharedResourceRow | null, unknown> {
  const { sharing } = params.deps.storage;
  const { sharedResourceId, token, libraryEntryId } = params.input;

  if (sharedResourceId) {
    return sharing.getSharedResourceById(sharedResourceId);
  }
  if (token) {
    return readEffect(() =>
      hashSecretToken(params.deps.services.crypto, token),
    ).pipe(
      Effect.flatMap((tokenHash) =>
        sharing.getSharedResourceByPublicTokenHash(tokenHash),
      ),
    );
  }
  if (libraryEntryId) {
    return sharing.getPublicSharedLibraryEntryResourceByLibraryEntryId(
      libraryEntryId,
    );
  }
  return Effect.fail(
    new Error(
      "A shared resource identifier, library entry, or token is required",
    ),
  );
}

export function resolveSharedResourceAccess(params: {
  input: GetSharedResourceInput;
  deps: SharedAccessDeps;
}): Effect.Effect<
  {
    sharedResource: SharedResourceRow & {
      resource_type: SharedResourceType;
      access_mode: SharedResourceAccessMode;
    };
    ownerUserId: string;
  },
  unknown
> {
  const { input, deps } = params;
  return Effect.gen(function* () {
    const found = yield* findSharedResource(params);
    if (!found) {
      return yield* Effect.fail(
        new Error(
          input.token && !input.sharedResourceId
            ? "Invalid shared resource token"
            : "Shared resource not found",
        ),
      );
    }

    const sharedResource = yield* attempt(() => {
      assertSupportedSharedResource(found);
      return found;
    });
    yield* authorizeSharedResourceAccess({
      deps,
      sharedResource,
      token: input.token,
      allowPublicLibraryEntryRoute:
        input.libraryEntryId != null &&
        input.sharedResourceId == null &&
        input.token == null,
    });

    return {
      sharedResource,
      ownerUserId: sharedResource.owner_user_id,
    };
  });
}

export function resolveSharedSearchAccess(params: {
  input: ExecuteSharedSearchInput | GetSharedSearchScopeInput;
  deps: SharedAccessDeps;
}): Effect.Effect<
  {
    sharedResource: SharedResourceRow & {
      resource_type: "search_scope";
      access_mode: SharedResourceAccessMode;
      metadata: SharedSearchScopeDefinition;
    };
    searchInput: SearchContentInput;
    ownerUserId: string;
  },
  unknown
> {
  return Effect.gen(function* () {
    const { sharedResource, ownerUserId } = yield* resolveSharedResourceAccess({
      input: params.input,
      deps: params.deps,
    });

    return yield* attempt(() => {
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
    });
  });
}

type SharedLibraryEntryAccess = {
  sharedResource: SharedResourceRow & {
    resource_type: "library_entry";
    access_mode: SharedResourceAccessMode;
    resource_id: string;
  };
  ownerUserId: string;
  ownerLibraryEntryId: string;
  libraryEntry: SharedLibraryEntryRow;
  contentType: SharedLibraryEntryContentType;
};

function readSharedLibraryEntryAccess({
  input,
  deps,
}: {
  input: GetSharedResourceInput;
  deps: SharedAccessDeps;
}): Effect.Effect<SharedLibraryEntryAccess, unknown> {
  return Effect.gen(function* () {
    const { sharing } = deps.storage;
    const access = yield* resolveSharedResourceAccess({ input, deps });
    const { ownerUserId } = access;
    const sharedResource = yield* attempt(() => {
      const resource: SharedResourceRow = access.sharedResource;
      assertSharedLibraryEntryResource(resource);
      return resource;
    });

    const contentEntity = yield* sharing.getShareableContentEntityById({
      ownerUserId,
      contentEntityId: sharedResource.resource_id,
    });
    if (!contentEntity) {
      return yield* Effect.fail(new Error("Shared library entry not found"));
    }

    const contentType = yield* attempt(() =>
      normalizeSharedLibraryEntryContentType(contentEntity.content_type),
    );
    const ownerLibraryEntryId =
      yield* sharing.getUserLibraryEntryIdForContentId({
        userId: ownerUserId,
        contentEntityId: contentEntity.id,
      });
    if (!ownerLibraryEntryId) {
      return yield* Effect.fail(new Error("Shared library entry not found"));
    }

    return {
      sharedResource,
      ownerUserId,
      ownerLibraryEntryId,
      libraryEntry: {
        id: ownerLibraryEntryId,
        content_id: contentEntity.id,
        content_type: contentEntity.content_type,
      },
      contentType,
    };
  });
}

/** The Promise contract of `openSharedResource`. */
export function resolveSharedLibraryEntryAccess(params: {
  input: GetSharedResourceInput;
  deps: SharedAccessDeps;
}): Promise<SharedLibraryEntryAccess> {
  return runBoundaryEffect(readSharedLibraryEntryAccess(params));
}
