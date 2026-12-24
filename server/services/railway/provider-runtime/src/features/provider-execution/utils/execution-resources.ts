import { randomUUID } from "node:crypto";
import { Effect, Result } from "effect";
import type { AiExecution, AiExecutionSessionBinding } from "../../core/types";
import type {
  AiRuntimeConnectionCredential,
  AiRuntimeEncryptedConnectionCredential,
  NativeStateHomeLease,
  NativeStateHomeManagerInterface,
  SessionLeaseParams,
} from "../../provider-state/types";
import { attempt, cleanUp } from "../../core/utils/attempt";
import { restoreNativeHomeBundle } from "../../core/utils/native-home-bundle";
import type {
  SubscriptionCredentialLease,
  SubscriptionCredentialOwner,
} from "../../subscription-auth/types";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { subscriptionAuthenticationFailure } from "../../core/utils/subscription-auth-failure";
import { saveOutcome } from "./save-outcome";
import type { ExecutionMcpProxy } from "./mcp-proxy";
import type {
  ExecutionWorkspaceLease,
  ExecutionWorkspaceManager,
} from "./workspace-manager";
import type { RuntimeProcessHandle } from "../types";

/**
 * What one attempt holds. Each step of the attempt adds its resource as soon
 * as it has it, so that a later failure can still release it.
 */
export interface ExecutionResources {
  readonly leaseToken: string;
  /** Whether the attempt still owns the session. */
  sessionLeased: boolean;
  subscriptionLease?: SubscriptionCredentialLease;
  nativeHome?: NativeStateHomeLease;
  workspace?: ExecutionWorkspaceLease;
  process?: RuntimeProcessHandle;
  mcpProxy?: ExecutionMcpProxy;
  mcpTokenIssued: boolean;
}

export function createExecutionResources(): ExecutionResources {
  return {
    leaseToken: randomUUID(),
    sessionLeased: false,
    mcpTokenIssued: false,
  };
}

export interface ProviderPreparationDeps {
  storage: {
    decryptConnectionCredential(
      stored: AiRuntimeEncryptedConnectionCredential,
    ): AiRuntimeConnectionCredential;
  };
  credentials: Pick<SubscriptionCredentialOwner, "acquire">;
  stateHomes: Pick<NativeStateHomeManagerInterface, "acquire">;
  workspaces: Pick<ExecutionWorkspaceManager, "acquire">;
}

/** What the provider process of an attempt starts with. */
export interface PreparedProvider {
  launchCredential: Pick<
    AiRuntimeConnectionCredential,
    "connection" | "credential"
  >;
  subscriptionAuthProvider?: "codex" | "claude" | "muse";
  nativeHome: NativeStateHomeLease;
  workspace: ExecutionWorkspaceLease;
}

/** Prepares the credential, native home and workspace of the provider. */
export function prepareProvider(
  deps: ProviderPreparationDeps,
  params: {
    execution: AiExecution;
    session: AiExecutionSessionBinding;
    stored: AiRuntimeEncryptedConnectionCredential;
    authenticationRetry: boolean;
    resources: ExecutionResources;
    signal: AbortSignal;
  },
): Effect.Effect<PreparedProvider, unknown> {
  const { execution, session, resources, signal } = params;
  return Effect.gen(function* () {
    // Only decrypt after the lease is registered for cleanup. Each
    // attempt gets its own fresh credential, including after a retry.
    const { workspaceId } = session;
    if (!workspaceId) {
      return yield* Effect.fail(
        new Error("Provider session has no workspace identity"),
      );
    }
    const connectionSecret = yield* attempt(() =>
      deps.storage.decryptConnectionCredential(params.stored),
    );
    const { connection } = connectionSecret;
    const subscriptionProvider =
      connection.provider === "codex" ||
      connection.provider === "claude" ||
      connection.provider === "muse"
        ? connection.provider
        : undefined;
    const prepareNativeHome = (directory?: string) =>
      deps.stateHomes
        .acquire({
          directory,
          sessionId: session.id,
          checkpoint: session.stateBundleId
            ? {
                objectPath: session.stateBundleId,
                generation: session.stateGeneration,
                checksum: session.stateBundleChecksum,
              }
            : undefined,
          signal,
        })
        .pipe(
          Effect.map((home) => {
            resources.nativeHome = home;
            return home;
          }),
        );
    const prepareCredentialAndHome = Effect.gen(function* () {
      if (subscriptionProvider && connection.authMode === "subscription") {
        resources.subscriptionLease = yield* attempt(() =>
          deps.credentials.acquire({
            userId: execution.userId,
            connectionId: execution.connectionId,
            connectionCredential: connectionSecret,
            prepare: async (path) => {
              await runRuntimeEffect(prepareNativeHome(path));
            },
            forValidation: params.authenticationRetry,
          }),
        );
        return;
      }
      const home = yield* prepareNativeHome();
      yield* attempt(() => signal.throwIfAborted());
      if (connection.authMode === "subscription" && !session.stateBundleId) {
        yield* attempt(() =>
          restoreNativeHomeBundle(connectionSecret.credential, home.path),
        );
      }
    });
    const prepareWorkspace = deps.workspaces
      .acquire(execution.request, { workspaceId })
      .pipe(
        Effect.map((workspace) => {
          resources.workspace = workspace;
          return workspace;
        }),
      );
    // Workspace acquisition clears a session directory, so it must
    // follow the lease. Wait for both resources even if one fails so
    // cleanup cannot race the other acquisition.
    const [home, workspace] = yield* Effect.all(
      [
        Effect.result(prepareCredentialAndHome),
        Effect.result(prepareWorkspace),
      ],
      { concurrency: "unbounded" },
    );
    if (Result.isFailure(home) && Result.isFailure(workspace)) {
      return yield* Effect.fail(
        new AggregateError(
          [home.failure, workspace.failure],
          "Provider and workspace preparation failed",
        ),
      );
    }
    if (Result.isFailure(workspace)) {
      return yield* Effect.fail(workspace.failure);
    }
    if (Result.isFailure(home)) return yield* Effect.fail(home.failure);
    yield* attempt(() => signal.throwIfAborted());
    if (!resources.nativeHome) {
      return yield* Effect.fail(
        new Error("Provider native home was not prepared"),
      );
    }
    return {
      launchCredential: resources.subscriptionLease ?? connectionSecret,
      subscriptionAuthProvider: resources.subscriptionLease
        ? subscriptionProvider
        : undefined,
      nativeHome: resources.nativeHome,
      workspace: workspace.success,
    };
  });
}

/**
 * Stops the provider, then gives back everything that the attempt holds. A
 * failed step is reported, and the later steps still run.
 */
export function releaseExecutionResources(
  storage: {
    releaseSessionLease(params: SessionLeaseParams): Promise<unknown>;
    revokeMcpTokens(executionId: string): Promise<void>;
  },
  params: {
    executionId: string;
    sessionId: string;
    resources: ExecutionResources;
  },
): Effect.Effect<void, unknown> {
  const { executionId, resources } = params;
  const step = (resource: string, release: Effect.Effect<unknown, unknown>) =>
    cleanUp(release, { executionId, resource });
  return Effect.gen(function* () {
    const { process, mcpProxy, workspace, nativeHome } = resources;
    if (process) {
      process.cancel();
      // The attempt has already handled how its process ended.
      yield* Effect.ignore(attempt(() => process.wait()));
    }
    if (mcpProxy) yield* step("MCP proxy", mcpProxy.close);
    if (resources.sessionLeased) {
      yield* step(
        "session lease",
        saveOutcome(() =>
          storage.releaseSessionLease({
            sessionId: params.sessionId,
            executionId,
            leaseToken: resources.leaseToken,
          }),
        ),
      );
    }
    if (workspace) yield* step("workspace", workspace.dispose);
    if (nativeHome) yield* step("native home", nativeHome.dispose);
    const revokeTokens = resources.mcpTokenIssued
      ? Effect.tryPromise({
          try: () => storage.revokeMcpTokens(executionId),
          catch: (error) => {
            // Report even if closing the lease also fails.
            console.error("Provider MCP token revocation failed", {
              executionId,
              errorType: error instanceof Error ? error.name : typeof error,
            });
            return new Error("Provider MCP token revocation failed", {
              cause: error,
            });
          },
        })
      : Effect.void;
    const revoked = yield* Effect.exit(revokeTokens);
    yield* attempt(() => resources.subscriptionLease?.close()).pipe(
      // Credential capture was already attempted before classifying
      // the outcome. Do not replace that outcome (or its retry).
      Effect.catchIf(
        (error) => Boolean(subscriptionAuthenticationFailure(error)),
        () =>
          Effect.sync(() =>
            console.warn(
              "[provider-runtime] credential_cleanup_authentication_failed",
              { executionId },
            ),
          ),
      ),
    );
    yield* revoked;
  });
}
