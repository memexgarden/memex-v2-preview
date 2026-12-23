import { Effect } from "effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import type {
  LibraryResourcesBackgroundEvent,
  LibraryResourcesBackgroundRemoteInterface,
  LibraryResourcesBackgroundState,
} from "./types";

export interface LibraryResourcesBackgroundDeps extends BackgroundModuleDeps {}

export class LibraryResourcesBackgroundLogic extends LogicWithRPC<
  LibraryResourcesBackgroundDeps,
  LibraryResourcesBackgroundState,
  LibraryResourcesBackgroundEvent,
  LibraryResourcesBackgroundRemoteInterface
> {
  remoteInterface: LibraryResourcesBackgroundRemoteInterface =
    this.createRemoteInterface({
      events: this.events,
      listResources: this.listResources,
      setViewPublic: this.setViewPublic,
    });

  constructor(deps: LibraryResourcesBackgroundDeps) {
    super({ deps, initialState: {} });
  }

  listResources(
    input: Parameters<
      LibraryResourcesBackgroundRemoteInterface["listResources"]
    >[0],
  ) {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(
        Effect.gen({ self: this }, function* () {
          const scope = input?.scope ?? { type: "currentUser" as const };
          let currentUserId: string | null = null;
          if (scope.type === "currentUser") {
            currentUserId = yield* this.signedInUserId();
            if (!currentUserId) return { views: [], tags: [], tagFolders: [] };
          }
          return yield* cacheRead((readSignal) =>
            this.deps.storage.libraryResources.listResources(
              currentUserId,
              input,
              { signal: readSignal },
            ),
          );
        }),
        signal,
      ),
    );
  }

  /** Null also when the session check fails. */
  private signedInUserId() {
    const { auth } = this.deps.services;
    return Effect.gen(function* () {
      const session = yield* cacheRead(() => auth.refreshIdToken());
      if (!session.accessToken) return null;
      const user = yield* cacheRead(() => auth.getCurrentUser());
      return user?.uid ?? null;
    }).pipe(Effect.catch(() => Effect.succeed(null)));
  }

  setViewPublic(
    input: Parameters<
      LibraryResourcesBackgroundRemoteInterface["setViewPublic"]
    >[0],
  ) {
    return this.deps.storage.libraryResources.setViewPublic(input);
  }
}
