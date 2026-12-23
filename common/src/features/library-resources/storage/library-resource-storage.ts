import { Effect } from "effect";
import { readDatabase } from "../../core/storage/storage-read";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type {
  LibraryResourceSnapshot,
  ListLibraryResourcesInput,
  SetViewPublicInput,
  SetViewPublicOutput,
} from "../types";
import { mapLibraryResourceSnapshot } from "@app/common/features/core/utils/content/library-resource-snapshot";
import type {
  Database,
  Json,
} from "@app/common/features/core/database/database.types";
import type { CommonStorageModuleDeps } from "../../core/database/types";

type ListLibraryResourcesRpcReturn =
  Database["public"]["Functions"]["list_library_resources"]["Returns"];

function libraryResourcesScopeToJson(
  scope: ListLibraryResourcesInput["scope"],
): Json {
  const resolvedScope = scope ?? { type: "currentUser" as const };
  switch (resolvedScope.type) {
    case "currentUser":
      return { type: "currentUser" };
    case "user":
      return { type: "user", userId: resolvedScope.userId };
  }
}

function assertCurrentUserScopeAuthenticated(
  currentUserId: string | null,
): void {
  if (!currentUserId) {
    throw new Error("Authentication required");
  }
}

function toStorageError(error: unknown, fallbackMessage: string): Error {
  if (error instanceof Error) {
    return error;
  }
  if (
    error != null &&
    typeof error === "object" &&
    "message" in error &&
    typeof (error as { message?: unknown }).message === "string" &&
    (error as { message: string }).message.trim().length > 0
  ) {
    return new Error((error as { message: string }).message, {
      cause: error,
    });
  }
  return new Error(fallbackMessage, { cause: error });
}

export class LibraryResourceStorage {
  constructor(private readonly deps: CommonStorageModuleDeps) {}

  listResources(
    currentUserId: string | null,
    input: ListLibraryResourcesInput = {},
    options?: { signal?: AbortSignal },
  ): Promise<LibraryResourceSnapshot> {
    return runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        const scope = input.scope ?? { type: "currentUser" as const };
        if (scope.type === "currentUser") {
          assertCurrentUserScopeAuthenticated(currentUserId);
        }

        const data = yield* readDatabase(() =>
          this.deps.storage.rpc("list_library_resources", {
            p_scope: libraryResourcesScopeToJson(input.scope),
          }),
        ).pipe(
          Effect.catchDefect((error) =>
            Effect.die(
              toStorageError(error, "Failed to load library resources"),
            ),
          ),
        );
        return mapLibraryResourceSnapshot(
          data as ListLibraryResourcesRpcReturn,
          {
            userId:
              scope.type === "user"
                ? scope.userId
                : (currentUserId ?? undefined),
          },
        );
      }),
      options,
    );
  }

  async setViewPublic(input: SetViewPublicInput): Promise<SetViewPublicOutput> {
    const { error } = await this.deps.storage.rpc("set_view_public", {
      p_view_id: input.viewId,
      p_is_public: input.isPublic,
    });

    if (error) throw error;

    return input;
  }
}
