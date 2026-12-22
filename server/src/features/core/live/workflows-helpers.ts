import type {
  FunctionHandlerDeps,
  FunctionRequestContext,
} from "../handlers/types";

/** Splits the request fields off. `appDeps` keeps them at run time, because a rest binding makes the function bundler select every workflow. */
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
