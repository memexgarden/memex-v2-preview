import type { Effect } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type {
  MemexServicesCredential,
  MemexServicesCredentialKind,
} from "@app/common/features/memex-services/types";

/** The stored memex.garden credential of this instance. */
export interface InstanceMemexServicesCredentials {
  readCredentialKind(): Effect.Effect<
    MemexServicesCredentialKind | null,
    unknown
  >;
  readCredential(): Effect.Effect<MemexServicesCredential | null, unknown>;
  saveCredential(
    credential: MemexServicesCredential,
  ): Effect.Effect<void, unknown>;
  removeCredential(): Effect.Effect<void, unknown>;
}

export type ApiRoutingOperations = {
  resolveApiRouting: (read: (name: string) => string | undefined) => {
    publicUrl: string;
    restUrl: string;
    authUrl: string;
    storageUrl: string;
    functionsUrl: string;
    alwaysOnFunctionsUrl: string | undefined;
    serverlessFunctionsUrl: string | undefined;
    functionBases: string[];
    resolveFunctionEndpoint: (slug: string) => string;
    routeApiFetch: (fetchImpl: typeof fetch) => typeof fetch;
    clientFetch: (
      fetchImpl: typeof fetch,
      logger: LoggerServiceInterface,
    ) => typeof fetch;
  };
};
