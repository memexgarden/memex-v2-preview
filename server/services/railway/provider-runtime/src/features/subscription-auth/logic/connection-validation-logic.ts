import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { AiRuntimeConnection, AiRuntimeProvider } from "../../core/types";
import type {
  AiRuntimeConnectionCredential,
  AiRuntimeStorageInterface,
} from "../../provider-state/types";
import type {
  SubscriptionCredentialLease,
  SubscriptionCredentialOwner,
} from "../types";
import type { SubscriptionConnectionValidationServiceInterface } from "../services/types";
import { subscriptionAuthenticationFailure } from "../../core/utils/subscription-auth-failure";
import { attempt } from "../../core/utils/attempt";

interface ConnectionValidationLogicDeps {
  storage: Pick<
    AiRuntimeStorageInterface,
    "getConnection" | "getConnectionCredential" | "setConnectionValidation"
  >;
  credentials: Pick<SubscriptionCredentialOwner, "acquire">;
  subscriptions: SubscriptionConnectionValidationServiceInterface;
  validateApiKey: (
    provider: AiRuntimeProvider,
    credential: string,
  ) => Effect.Effect<string, unknown>;
  /** Runs when a connection that was not connected becomes connected. */
  onConnected: (connection: AiRuntimeConnection) => void;
}

export class ConnectionValidationLogic extends Logic<
  ConnectionValidationLogicDeps,
  Record<string, never>
> {
  constructor(deps: ConnectionValidationLogicDeps) {
    super({ deps, initialState: {} });
  }

  /**
   * A caller that leaves stops this only before the provider gets the
   * credential. The result of a check that started is always saved.
   */
  validate(
    userId: string,
    connectionId: string,
  ): Effect.Effect<AiRuntimeConnection, unknown> {
    return Effect.gen({ self: this }, function* () {
      const stored = yield* this.deps.storage.getConnectionCredential(
        userId,
        connectionId,
      );
      return yield* Effect.uninterruptible(
        this.validateStored(stored).pipe(
          Effect.tap((connection) =>
            Effect.sync(() => {
              if (
                stored.connection.status !== "connected" &&
                connection.status === "connected"
              )
                this.deps.onConnected(connection);
            }),
          ),
        ),
      );
    });
  }

  private validateStored(
    stored: AiRuntimeConnectionCredential,
  ): Effect.Effect<AiRuntimeConnection, unknown> {
    const { id: connectionId, userId, provider, authMode } = stored.connection;
    if (
      authMode === "subscription" &&
      (provider === "codex" || provider === "claude" || provider === "muse")
    ) {
      return Effect.acquireUseRelease(
        attempt(() =>
          this.deps.credentials.acquire({
            userId,
            connectionId,
            forValidation: true,
          }),
        ),
        (lease) => this.validateLease(provider, lease),
        (lease) => attempt(() => lease.close()),
      ).pipe(
        Effect.andThen(this.deps.storage.getConnection(userId, connectionId)),
      );
    }

    const { credentialIv } = stored;
    return (
      authMode === "api_key"
        ? this.deps.validateApiKey(provider, stored.credential)
        : attempt(() =>
            this.deps.subscriptions.validate({
              provider,
              credential: stored.credential,
            }),
          )
    ).pipe(
      Effect.tapError((error) => {
        const message = error instanceof Error ? error.message : String(error);
        return subscriptionAuthenticationFailure(error) ||
          (error instanceof Error &&
            /rejected the supplied API key/.test(message))
          ? this.deps.storage.setConnectionValidation({
              userId,
              connectionId,
              credentialIv,
              valid: false,
              error: message,
            })
          : Effect.void;
      }),
      Effect.andThen(
        this.deps.storage.setConnectionValidation({
          userId,
          connectionId,
          credentialIv,
          valid: true,
        }),
      ),
    );
  }

  private validateLease(
    provider: AiRuntimeProvider,
    lease: SubscriptionCredentialLease,
  ): Effect.Effect<void, unknown> {
    return attempt(() =>
      this.deps.subscriptions.validate({
        provider,
        credential: lease.credential,
        nativeHome: lease.path,
        signal: lease.signal,
      }),
    ).pipe(
      Effect.tapError((error) =>
        Effect.gen(function* () {
          // Keep newly rotated credentials even when a later provider call fails.
          yield* attempt(() => lease.flush());
          if (subscriptionAuthenticationFailure(error))
            yield* attempt(() => lease.requireReauthentication());
        }),
      ),
      Effect.andThen(attempt(() => lease.confirmValidation())),
    );
  }
}
