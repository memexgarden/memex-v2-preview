import { Effect } from "effect";
import { attempt } from "./operation.mjs";

// The same limit as a database connection in server.mjs, and as Better Auth's
// own retry of a provider discovery.
const PROVIDER_REQUEST_TIMEOUT_MS = 10_000;

/**
 * Better Auth gives its provider requests no time limit and takes no signal.
 * After the limit the sign-in fails and a late answer has no effect: nothing
 * is stored before the provider has answered.
 */
export const limitProviderRequest = (request) =>
  attempt(request).pipe(Effect.timeout(PROVIDER_REQUEST_TIMEOUT_MS));

/** Limits the requests of a provider callback. Put it after genericOAuth. */
export const providerTimeLimit = () => ({
  id: "memex-provider-time-limit",
  init: ({ socialProviders }) => ({
    context: {
      socialProviders: socialProviders.map((provider) => ({
        ...provider,
        validateAuthorizationCode: (input) =>
          Effect.runPromise(
            limitProviderRequest(() =>
              provider.validateAuthorizationCode(input),
            ),
          ),
        getUserInfo: (tokens) =>
          Effect.runPromise(
            limitProviderRequest(() => provider.getUserInfo(tokens)),
          ),
      })),
    },
  }),
});
