import { Effect, Exit } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import type {
  OAuthAuthorizationRequest,
  OAuthRelayServiceInterface,
} from "../services/types";

export interface OAuthConnectorConsentLogicState {
  verifyClientState: TaskState;
  verifyClientError: string | null;
  verifiedClientName: string | null;
  authorizeState: TaskState;
  authorizeError: string | null;
}

export interface OAuthConnectorConsentLogicDependencies {
  auth: Pick<OptionsContextType["bgModules"]["auth"], "refreshIdToken">;
  errorHandling?: Pick<
    OptionsContextType["bgModules"]["errorHandling"],
    "events"
  >;
  oauthRelay: OAuthRelayServiceInterface;
  endpoint: string;
  clientLookupEndpoint: string;
  authorizationRequest: OAuthAuthorizationRequest;
  accessDeniedRedirectUrl: string;
  assignLocation: (url: string) => void;
}

type ClientLookup = Pick<
  OAuthConnectorConsentLogicDependencies,
  "oauthRelay" | "clientLookupEndpoint" | "authorizationRequest"
>;

const isSameClientRequest = (
  one: Omit<ClientLookup, "oauthRelay">,
  other: Omit<ClientLookup, "oauthRelay">,
): boolean =>
  one.clientLookupEndpoint === other.clientLookupEndpoint &&
  one.authorizationRequest.client_id === other.authorizationRequest.client_id &&
  one.authorizationRequest.redirect_uri ===
    other.authorizationRequest.redirect_uri;

function lookUpClientName({
  oauthRelay,
  clientLookupEndpoint,
  authorizationRequest,
}: ClientLookup): Effect.Effect<string, Error> {
  return Effect.gen(function* () {
    const response = yield* Effect.tryPromise({
      try: (signal) =>
        oauthRelay.lookupClient({
          endpoint: clientLookupEndpoint,
          clientId: authorizationRequest.client_id,
          redirectUri: authorizationRequest.redirect_uri,
          signal,
        }),
      catch: (error) =>
        error instanceof Error
          ? error
          : new Error("Could not verify this connector request."),
    });
    const payload = yield* Effect.promise(
      () =>
        response.json().catch(() => null) as Promise<{
          client_name?: string;
        } | null>,
    );
    const clientName = payload?.client_name?.trim();
    if (!response.ok || !clientName) {
      return yield* Effect.fail(
        new Error("This connector request is invalid or no longer registered."),
      );
    }
    return clientName;
  });
}

/**
 * Rule W: the person approved the connector, so the grant finishes also when
 * the page closes. Gives the address that continues in the connector.
 */
function grantAuthorization({
  auth,
  oauthRelay,
  endpoint,
  authorizationRequest,
}: Pick<
  OAuthConnectorConsentLogicDependencies,
  "auth" | "oauthRelay" | "endpoint" | "authorizationRequest"
>): Effect.Effect<string, unknown> {
  return Effect.gen(function* () {
    const session = yield* Effect.tryPromise({
      try: () => auth.refreshIdToken(),
      catch: (error) => error,
    });
    const response = yield* Effect.tryPromise({
      try: () =>
        oauthRelay.authorize({
          endpoint,
          accessToken: session.accessToken,
          authorizationRequest,
        }),
      catch: (error) => error,
    });
    const payload = yield* Effect.promise(
      () =>
        response.json().catch(() => null) as Promise<{
          redirectTo?: string;
          error?: string;
          error_description?: string;
        } | null>,
    );
    if (!response.ok) {
      return yield* Effect.fail(
        new Error(
          payload?.error_description ??
            payload?.error ??
            "Authorization failed.",
        ),
      );
    }
    if (!payload?.redirectTo) {
      return yield* Effect.fail(new Error("Missing redirect target."));
    }
    return payload.redirectTo;
  }).pipe(Effect.uninterruptible);
}

export class OAuthConnectorConsentLogic extends Logic<
  Pick<OAuthConnectorConsentLogicDependencies, "auth" | "errorHandling"> & {
    initialInputs: Omit<
      OAuthConnectorConsentLogicDependencies,
      "auth" | "errorHandling"
    >;
  },
  OAuthConnectorConsentLogicState
> {
  constructor(
    deps: Pick<
      OAuthConnectorConsentLogicDependencies,
      "auth" | "errorHandling"
    > & {
      initialInputs: Omit<
        OAuthConnectorConsentLogicDependencies,
        "auth" | "errorHandling"
      >;
    },
  ) {
    super({
      deps,

      initialState: {
        verifyClientState: "pristine",
        verifyClientError: null,
        verifiedClientName: null,
        authorizeState: "pristine",
        authorizeError: null,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    await this.verifyClient();
  }

  protected onInputsChange(
    previous: Omit<
      OAuthConnectorConsentLogicDependencies,
      "auth" | "errorHandling"
    >,
  ): void {
    if (!isSameClientRequest(previous, this.currentInputs)) {
      void this.verifyClient();
    }
  }

  private verifyClient = async (): Promise<void> => {
    await this.executeTask("verifyClient", () => this.readVerifiedClient());
  };

  /** Shows the server's name of the client that the page asks for now. */
  private readVerifiedClient(): Effect.Effect<void, Error> {
    return Effect.gen({ self: this }, function* () {
      const inputs = this.currentInputs;
      const verified = yield* Effect.exit(lookUpClientName(inputs));
      // The request changed during the lookup, so its answer is not for it.
      if (!isSameClientRequest(inputs, this.currentInputs)) {
        return yield* this.readVerifiedClient();
      }
      this.setState({
        verifiedClientName: Exit.isSuccess(verified) ? verified.value : null,
      });
      yield* verified;
    });
  }

  authorize = async (): Promise<void> => {
    if (this.state.verifyClientState !== "success") {
      return;
    }
    const { signal } = this;
    const { assignLocation } = this.currentInputs;
    const grant = grantAuthorization({
      auth: this.deps.auth,
      ...this.currentInputs,
    });
    await this.executeTask("authorize", () =>
      Effect.gen(function* () {
        const redirectTo = yield* grant;
        if (signal.aborted) return;
        yield* Effect.try({
          try: () => assignLocation(redirectTo),
          catch: (error) => error,
        });
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => this.reportAuthorizeFailure(error)),
        ),
        Effect.mapError(
          (error) =>
            new Error(error instanceof Error ? error.message : "Try again."),
        ),
        Effect.uninterruptible,
      ),
    );
  };

  private reportAuthorizeFailure(error: unknown): void {
    this.deps.errorHandling?.events.emitDetached({
      type: "captureError",
      error,
      options: { context: "oauth connector consent", errorClass: "red" },
    });
  }

  cancel = (): void => {
    this.currentInputs.assignLocation(
      this.currentInputs.accessDeniedRedirectUrl,
    );
  };
}
