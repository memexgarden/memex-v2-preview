import type {
  FunctionHandlerDeps,
  FunctionRequestContext,
} from "../handlers/types";

/** Only the type of `appDeps` leaves the request fields out. The object still has them. */
export function splitFunctionDeps(deps: FunctionHandlerDeps): {
  appDeps: Omit<FunctionHandlerDeps, keyof FunctionRequestContext>;
  requestContext: FunctionRequestContext;
} {
  const {
    getApiUrl,
    getPublishableKey,
    request,
    userId,
    authClaims,
    isServiceRequest,
    fixtureBundleId,
    invokeFunction,
    invokeRegisteredFunction,
    backgroundTaskTracker,
  } = deps;
  return {
    appDeps: deps,
    requestContext: {
      getApiUrl,
      getPublishableKey,
      request,
      userId,
      authClaims,
      isServiceRequest,
      fixtureBundleId,
      invokeFunction,
      invokeRegisteredFunction,
      backgroundTaskTracker,
    },
  };
}
