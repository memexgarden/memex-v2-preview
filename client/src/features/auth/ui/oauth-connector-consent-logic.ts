import { Effect } from "effect";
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
    if (
      previous.clientLookupEndpoint !==
        this.currentInputs.clientLookupEndpoint ||
      previous.authorizationRequest.client_id !==
        this.currentInputs.authorizationRequest.client_id ||
      previous.authorizationRequest.redirect_uri !==
        this.currentInputs.authorizationRequest.redirect_uri
    ) {
      void this.verifyClient();
    }
  }

  private verifyClient = async (): Promise<void> => {
    await this.executeTask("verifyClient", async () => {
      try {
        const response = await this.currentInputs.oauthRelay.lookupClient({
          endpoint: this.currentInputs.clientLookupEndpoint,
          clientId: this.currentInputs.authorizationRequest.client_id,
          redirectUri: this.currentInputs.authorizationRequest.redirect_uri,
          signal: this.signal,
        });
        if (this.signal.aborted) return;
        const payload = (await response.json().catch(() => null)) as {
          client_name?: string;
          error?: string;
        } | null;
        if (this.signal.aborted) return;

        if (!response.ok || !payload?.client_name?.trim()) {
          throw new Error(
            "This connector request is invalid or no longer registered.",
          );
        }

        this.setState({
          verifiedClientName: payload.client_name.trim(),
        });
      } catch (error) {
        if (this.signal.aborted) return;
        this.setState({ verifiedClientName: null });
        throw new Error(
          error instanceof Error
            ? error.message
            : "Could not verify this connector request.",
        );
      }
    });
  };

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
