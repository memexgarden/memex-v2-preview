import type { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { AiRuntimeConnection, AiRuntimeProvider } from "../../core/types";
import type {
  AiRuntimeConnectionCredential,
  AiRuntimeStorageInterface,
} from "../../provider-state/types";
import type { SubscriptionCredentialOwner } from "../types";
import type { SubscriptionConnectionValidationServiceInterface } from "../services/types";
import { subscriptionAuthenticationFailure } from "../../core/utils/subscription-auth-failure";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";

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

  async validate(
    userId: string,
    connectionId: string,
  ): Promise<AiRuntimeConnection> {
    const stored = await runRuntimeEffect(
      this.deps.storage.getConnectionCredential(userId, connectionId),
    );
    const connection = await this.validateStored(userId, connectionId, stored);
    if (
      stored.connection.status !== "connected" &&
      connection.status === "connected"
    )
      this.deps.onConnected(connection);
    return connection;
  }

  private async validateStored(
    userId: string,
    connectionId: string,
    stored: AiRuntimeConnectionCredential,
  ): Promise<AiRuntimeConnection> {
    const { provider, authMode } = stored.connection;
    if (
      authMode === "subscription" &&
      (provider === "codex" || provider === "claude" || provider === "muse")
    ) {
      const lease = await this.deps.credentials.acquire({
        userId,
        connectionId,
        forValidation: true,
      });
      try {
        try {
          await this.deps.subscriptions.validate({
            provider,
            credential: lease.credential,
            nativeHome: lease.path,
            signal: lease.signal,
          });
        } catch (error) {
          // Keep newly rotated credentials even when a later provider call fails.
          await lease.flush();
          if (subscriptionAuthenticationFailure(error))
            await lease.requireReauthentication();
          throw error;
        }
        await lease.confirmValidation();
      } finally {
        await lease.close();
      }
      return runRuntimeEffect(
        this.deps.storage.getConnection(userId, connectionId),
      );
    }

    try {
      if (authMode === "api_key")
        await runRuntimeEffect(
          this.deps.validateApiKey(provider, stored.credential),
        );
      else
        await this.deps.subscriptions.validate({
          provider,
          credential: stored.credential,
        });
    } catch (error) {
      if (
        subscriptionAuthenticationFailure(error) ||
        /rejected the supplied API key/.test(
          error instanceof Error ? error.message : "",
        )
      ) {
        await runRuntimeEffect(
          this.deps.storage.setConnectionValidation({
            userId,
            connectionId,
            credentialIv: stored.credentialIv,
            valid: false,
            error: error instanceof Error ? error.message : String(error),
          }),
        );
      }
      throw error;
    }
    return runRuntimeEffect(
      this.deps.storage.setConnectionValidation({
        userId,
        connectionId,
        credentialIv: stored.credentialIv,
        valid: true,
      }),
    );
  }
}
