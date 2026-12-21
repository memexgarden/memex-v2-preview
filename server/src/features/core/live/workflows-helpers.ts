import type {
  FunctionHandlerDeps,
  FunctionRequestContext,
} from "../handlers/types";

export function splitFunctionDeps({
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
  ...appDeps
}: FunctionHandlerDeps): {
  appDeps: Omit<FunctionHandlerDeps, keyof FunctionRequestContext>;
  requestContext: FunctionRequestContext;
} {
  return {
    appDeps,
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
