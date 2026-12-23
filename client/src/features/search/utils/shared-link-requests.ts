import { Effect } from "effect";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import { hydrateCompactTagEntities } from "@app/common/features/core/utils/content/compact-tag";
import type { CommonAppDependencies } from "@/features/core/live/setup/types";
import type { SearchBackgroundRemoteInterface } from "../logic/types";

type SharedLinkRead =
  | "executeSharedSearch"
  | "listSharedLibraryEntryLinks"
  | "listSharedNoteSourcesForContent"
  | "listSharedResourceGrants"
  | "listSharedSearchLinks"
  | "listVisitedSharedSearchLinks";

/**
 * A read takes the signal of its RPC caller. The requests that record a visit
 * to the link are not here, because they must finish.
 */
type SharedLinkReads = {
  [Name in SharedLinkRead]: (
    params: Parameters<SearchBackgroundRemoteInterface[Name]>[0],
    signal: AbortSignal,
  ) => ReturnType<SearchBackgroundRemoteInterface[Name]>;
};

type SharedLinkRequests = Pick<
  SearchBackgroundRemoteInterface,
  | "resolveSharedInvite"
  | "getSharedResource"
  | "getSharedSearchScope"
  | "createSharedSearchScope"
  | "ensureSharedLibraryEntryLink"
  | "createSharedLibraryEntryInvite"
  | "claimSharedResourceInvite"
  | "deleteSharedSearchLink"
  | "deleteSharedLibraryEntryLink"
  | "deleteSharedResourceGrant"
  | "updateSharedSearchLinkMetadata"
  | "updateSharedLibraryEntryLinkMetadata"
  | "updateSharedLibraryEntryLinkPermission"
  | "deleteVisitedSharedSearchLink"
  | "updateVisitedSharedSearchLinkAlias"
> &
  SharedLinkReads;

/** Requests of the search module for shared links, invites and shared searches. */
export const createSharedLinkRequests = (deps: {
  services: Pick<CommonAppDependencies["services"], "auth" | "cloudFunctions">;
}): SharedLinkRequests => ({
  createSharedSearchScope: async (params) =>
    deps.services.cloudFunctions.callFunction(
      "create-shared-search-scope",
      params,
    ),
  ensureSharedLibraryEntryLink: async (params) =>
    deps.services.cloudFunctions.callFunction(
      "ensure-shared-library-entry-link",
      params,
    ),
  createSharedLibraryEntryInvite: async (params) =>
    deps.services.cloudFunctions.callFunction(
      "create-shared-library-entry-invite",
      params,
    ),
  claimSharedResourceInvite: async (params) =>
    deps.services.cloudFunctions.callFunction(
      "claim-shared-resource-invite",
      params,
    ),
  resolveSharedInvite: async (params) =>
    deps.services.cloudFunctions.callFunction("resolve-shared-invite", params),
  getSharedResource: async (params) =>
    deps.services.cloudFunctions.callFunction("get-shared-resource", params),
  executeSharedSearch: (params, signal) =>
    runRpcRead(
      Effect.all(
        [
          Effect.tryPromise({
            try: () => deps.services.auth.getCurrentUser(),
            catch: (error) => error,
          }),
          Effect.tryPromise({
            try: (requestSignal) =>
              deps.services.cloudFunctions.callFunction(
                "execute-shared-search",
                params,
                { signal: requestSignal },
              ),
            catch: (error) => error,
          }),
        ],
        { concurrency: "unbounded" },
      ).pipe(
        Effect.map(([user, response]) => ({
          ...response,
          referencedTags: hydrateCompactTagEntities(
            response.referencedTags,
            user?.uid,
          ),
        })),
      ),
      signal,
    ),
  getSharedSearchScope: async (params) =>
    deps.services.cloudFunctions.callFunction(
      "get-shared-search-scope",
      params,
    ),
  listSharedSearchLinks: (params, signal) =>
    deps.services.cloudFunctions.callFunction(
      "list-shared-search-links",
      params,
      { signal },
    ),
  listSharedLibraryEntryLinks: (params, signal) =>
    deps.services.cloudFunctions.callFunction(
      "list-shared-library-entry-links",
      params,
      { signal },
    ),
  listSharedNoteSourcesForContent: (params, signal) =>
    deps.services.cloudFunctions.callFunction(
      "list-shared-note-sources-for-content",
      params,
      { signal },
    ),
  listSharedResourceGrants: (params, signal) =>
    deps.services.cloudFunctions.callFunction(
      "list-shared-resource-grants",
      params,
      { signal },
    ),
  listVisitedSharedSearchLinks: (params, signal) =>
    deps.services.cloudFunctions.callFunction(
      "list-visited-shared-search-links",
      params,
      { captureError: true, signal },
    ),
  deleteSharedSearchLink: async (params) =>
    deps.services.cloudFunctions.callFunction(
      "delete-shared-search-link",
      params,
    ),
  deleteSharedLibraryEntryLink: async (params) =>
    deps.services.cloudFunctions.callFunction(
      "delete-shared-library-entry-link",
      params,
    ),
  deleteSharedResourceGrant: async (params) =>
    deps.services.cloudFunctions.callFunction(
      "delete-shared-resource-grant",
      params,
    ),
  updateSharedSearchLinkMetadata: async (params) =>
    deps.services.cloudFunctions.callFunction(
      "update-shared-search-link-metadata",
      params,
    ),
  updateSharedLibraryEntryLinkMetadata: async (params) =>
    deps.services.cloudFunctions.callFunction(
      "update-shared-library-entry-link-metadata",
      params,
    ),
  updateSharedLibraryEntryLinkPermission: async (params) =>
    deps.services.cloudFunctions.callFunction(
      "update-shared-library-entry-link-permission",
      params,
    ),
  deleteVisitedSharedSearchLink: async (params) =>
    deps.services.cloudFunctions.callFunction(
      "delete-visited-shared-search-link",
      params,
    ),
  updateVisitedSharedSearchLinkAlias: async (params) =>
    deps.services.cloudFunctions.callFunction(
      "update-visited-shared-search-link-alias",
      params,
    ),
});
