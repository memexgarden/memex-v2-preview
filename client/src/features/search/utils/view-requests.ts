import { Effect } from "effect";
import type {
  GetViewInput,
  GetViewOutput,
  ListViewsOutput,
} from "@app/common/features/views/types";
import { waitForAbort } from "@/features/core/utils/cache-read";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import type { CommonAppDependencies } from "@/features/core/live/setup/types";
import type { SearchBackgroundRemoteInterface } from "../logic/types";

type ViewRequests = Pick<
  SearchBackgroundRemoteInterface,
  | "createView"
  | "updateView"
  | "deleteView"
  | "joinView"
  | "shareView"
  | "deleteSharedViewLink"
> & {
  getView(
    params: GetViewInput,
    signal: AbortSignal,
  ): Effect.Effect<GetViewOutput, unknown>;
  listViews(signal: AbortSignal): Effect.Effect<ListViewsOutput, unknown>;
};

function readView<A>({
  auth,
  signal,
  read,
}: {
  auth: CommonAppDependencies["services"]["auth"];
  signal: AbortSignal;
  read: (uid: string | undefined) => Effect.Effect<A, unknown>;
}) {
  const currentUser = Effect.tryPromise({
    try: () => auth.getCurrentUser(),
    catch: (error) => error,
  });

  return Effect.raceFirst(
    waitForAbort(signal).pipe(Effect.flatMap(() => Effect.fail(signal.reason))),
    Effect.gen(function* () {
      const uid = (yield* currentUser)?.uid;
      let unsubscribe: (() => void) | undefined;
      const accountChange = Effect.callback<never, AccountChangedError>(
        (resume) => {
          unsubscribe = auth.onAuthStateChanged((user) => {
            if (user?.uid !== uid)
              resume(Effect.fail(new AccountChangedError()));
          });
        },
      );
      const request = Effect.gen(function* () {
        const result = yield* read(uid);
        if ((yield* currentUser)?.uid !== uid) {
          return yield* Effect.fail(new AccountChangedError());
        }
        return result;
      });
      return yield* Effect.raceFirst(accountChange, request).pipe(
        Effect.ensuring(Effect.sync(() => unsubscribe?.())),
      );
    }),
  );
}

/** Requests of the search module for saved and shared views. */
export const createViewRequests = (deps: {
  services: Pick<CommonAppDependencies["services"], "auth" | "cloudFunctions">;
  storage: Pick<CommonAppDependencies["storage"], "views">;
}): ViewRequests => ({
  createView: async (params) => {
    const user = await deps.services.auth.getCurrentUser();
    if (!user) {
      throw new Error("User is not authenticated");
    }
    return deps.storage.views.createView(user.uid, params);
  },
  updateView: async (params) => {
    const user = await deps.services.auth.getCurrentUser();
    if (!user) {
      throw new Error("User is not authenticated");
    }
    return deps.storage.views.updateView(user.uid, params);
  },
  deleteView: async (params) => {
    const user = await deps.services.auth.getCurrentUser();
    if (!user) {
      throw new Error("User is not authenticated");
    }
    return deps.storage.views.deleteView(user.uid, params);
  },
  getView: (params, signal) =>
    readView({
      auth: deps.services.auth,
      signal,
      read: () =>
        Effect.tryPromise({
          try: (driverSignal) =>
            deps.services.cloudFunctions.callFunction("get-view", params, {
              skipJwtCheck: true,
              signal: driverSignal,
            }),
          catch: (error) => error,
        }),
    }),
  joinView: async (params) =>
    deps.services.cloudFunctions.callFunction("join-view", params),
  listViews: (signal) =>
    readView({
      auth: deps.services.auth,
      signal,
      read: (uid) =>
        uid === undefined
          ? Effect.succeed({ views: [], tagEntities: [] })
          : deps.storage.views.listViews(uid),
    }),
  shareView: async (params) =>
    deps.services.cloudFunctions.callFunction("share-view", params),
  deleteSharedViewLink: async (params) =>
    deps.services.cloudFunctions.callFunction(
      "delete-shared-view-link",
      params,
    ),
});
