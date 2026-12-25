import { Effect } from "effect";
import type {
  OpenRouterBillingCredential,
  AiRuntimeModel,
} from "@app/common/features/ai-runtime/types";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import { subscriptionAuthenticationFailure } from "../../core/utils/subscription-auth-failure";
import type { SubscriptionCredentialLease } from "../types";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  AiRuntimeCapabilitySnapshot,
  AiRuntimeConnection,
  AiRuntimeProvider,
} from "../../core/types";
import type { AiRuntimeStorageInterface } from "../../provider-state/types";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";

interface ProviderConnectionsDeps {
  storage: Pick<
    AiRuntimeStorageInterface,
    | "listConnections"
    | "getConnection"
    | "getConnectionCredential"
    | "revokeConnection"
    | "saveOpenRouterCredential"
    | "createConnection"
  >;
  validateApiKey: (
    provider: AiRuntimeProvider,
    apiKey: string,
  ) => Effect.Effect<string, unknown>;
  capabilities: (provider: AiRuntimeProvider) => AiRuntimeCapabilitySnapshot;
  initializeModels: (connection: AiRuntimeConnection) => void;
  onConnected: (connection: AiRuntimeConnection) => void;
  cancelConnection: (userId: string, connectionId: string) => void;
  acquireCredentials(params: {
    userId: string;
    connectionId: string;
  }): Promise<SubscriptionCredentialLease>;
  listModels(params: {
    connection: AiRuntimeConnection;
    credential: string;
    nativeHome?: string;
    signal?: AbortSignal;
  }): Promise<AiRuntimeModel[]>;
}

export class ProviderConnectionsLogic extends Logic<
  ProviderConnectionsDeps,
  Record<string, never>
> {
  constructor(deps: ProviderConnectionsDeps) {
    super({ deps, initialState: {} });
  }

  list(userId: string) {
    return runRuntimeEffect(this.deps.storage.listConnections(userId));
  }

  get(userId: string, connectionId: string) {
    return runRuntimeEffect(
      this.deps.storage.getConnection(userId, connectionId),
    );
  }

  async revoke(userId: string, connectionId: string): Promise<void> {
    await runRuntimeEffect(
      this.deps.storage.revokeConnection(userId, connectionId),
    );
    this.deps.cancelConnection(userId, connectionId);
  }

  async connectApiKey(params: {
    userId: string;
    provider: AiRuntimeProvider;
    apiKey: string;
    label?: string;
    billingCredential?: OpenRouterBillingCredential;
  }): Promise<{ connection: AiRuntimeConnection; created: boolean }> {
    const { userId, provider, apiKey, label } = params;
    const credential = await runRuntimeEffect(
      this.deps.validateApiKey(provider, apiKey),
    );
    const capabilities = this.deps.capabilities(provider);
    if (provider === "openrouter") {
      const billing = params.billingCredential;
      if (
        typeof billing?.ciphertext !== "string" ||
        !billing.ciphertext ||
        typeof billing.iv !== "string" ||
        !billing.iv ||
        typeof billing.keyHint !== "string" ||
        !billing.keyHint
      ) {
        throw new Error(
          "An encrypted OpenRouter billing credential is required",
        );
      }
      const connection = await runRuntimeEffect(
        this.deps.storage.saveOpenRouterCredential({
          userId,
          credential,
          capabilities,
          billing,
        }),
      );
      const created = connection.createdAt === connection.updatedAt;
      if (created) this.deps.initializeModels(connection);
      this.deps.onConnected(connection);
      return { connection, created };
    }
    const connection = await runRuntimeEffect(
      this.deps.storage.createConnection({
        userId,
        provider,
        authMode: "api_key",
        displayName: label?.trim() || `${provider} API key`,
        credential,
        capabilities,
      }),
    );
    this.deps.initializeModels(connection);
    this.deps.onConnected(connection);
    return { connection, created: true };
  }

  discoverModels(params: {
    userId: string;
    connectionId: string;
    signal: AbortSignal;
  }): Effect.Effect<AiRuntimeModel[], unknown> {
    const { userId, connectionId, signal } = params;
    return Effect.gen({ self: this }, function* () {
      const stored = yield* this.deps.storage.getConnectionCredential(
        userId,
        connectionId,
      );
      const refreshableSubscription =
        stored.connection.authMode === "subscription" &&
        (stored.connection.provider === "codex" ||
          stored.connection.provider === "claude" ||
          stored.connection.provider === "muse");
      if (!refreshableSubscription) {
        return yield* Effect.tryPromise({
          try: () => this.deps.listModels({ ...stored, signal }),
          catch: (error) => error,
        });
      }
      return yield* Effect.acquireUseRelease(
        Effect.tryPromise({
          try: () => this.deps.acquireCredentials({ userId, connectionId }),
          catch: (error) => error,
        }),
        (lease) => this.listLeasedModels(lease, signal),
        (lease) =>
          Effect.tryPromise({
            try: () => lease.close(),
            catch: (error) => error,
          }),
      );
    });
  }

  private listLeasedModels(
    lease: SubscriptionCredentialLease,
    signal: AbortSignal,
  ): Effect.Effect<AiRuntimeModel[], unknown> {
    return Effect.tryPromise({
      try: () =>
        this.deps.listModels({
          connection: lease.connection,
          credential: lease.credential,
          nativeHome: lease.path,
          signal: combineSignals(signal, lease.signal),
        }),
      catch: (error) => error,
    }).pipe(
      Effect.tapError((error) =>
        Effect.gen(function* () {
          // Keep newly rotated credentials even when a later provider call fails.
          yield* Effect.tryPromise({
            try: () => lease.flush(),
            catch: (reason) => reason,
          });
          if (!subscriptionAuthenticationFailure(error)) return;
          yield* Effect.tryPromise({
            try: () => lease.requireReauthentication(),
            catch: (reason) => reason,
          });
        }),
      ),
    );
  }
}
