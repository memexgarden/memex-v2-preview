import type { Effect } from "effect";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
  SearchRequest,
} from "../../core/handlers/types";
import type { StreamSearchInput } from "../logic/types";

export type { StreamSearchInput };

export function streamSearch(
  input: StreamSearchInput,
  deps: Pick<FunctionHandlerDeps, "streamSearchWorkflow"> & SearchRequest,
): Effect.Effect<Response, unknown> {
  return deps.streamSearchWorkflow(input, {
    request: deps.request,
    userId: deps.userId,
    authClaims: deps.authClaims,
    getApiUrl: deps.getApiUrl,
    getPublishableKey: deps.getPublishableKey,
    isServiceRequest: deps.isServiceRequest,
    fixtureBundleId: deps.fixtureBundleId,
    invokeFunction: deps.invokeFunction,
    invokeRegisteredFunction: deps.invokeRegisteredFunction,
    backgroundTaskTracker: deps.backgroundTaskTracker,
  });
}

export const streamSearchOptions: FunctionHandlerOptions = {
  demoAccess: "read",
  anonymousAccessAllowed: true,
};
