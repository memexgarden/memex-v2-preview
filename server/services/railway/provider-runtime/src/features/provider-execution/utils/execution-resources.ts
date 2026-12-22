import { randomUUID } from "node:crypto";
import type { AiExecution, AiExecutionSessionBinding } from "../../core/types";
import type {
  AiRuntimeConnectionCredential,
  AiRuntimeEncryptedConnectionCredential,
  SessionLeaseParams,
} from "../../provider-state/types";
import { restoreNativeHomeBundle } from "../../provider-state/utils/native-home-bundle";
import type { NativeStateHomeManager } from "../../provider-state/utils/native-state-home";
import type {
  SubscriptionCredentialLease,
  SubscriptionCredentialOwner,
} from "../../subscription-auth/logic/subscription-credential-logic";
import { subscriptionAuthenticationFailure } from "../../subscription-auth/utils/subscription-auth-failure";
import type { ExecutionMcpProxy } from "./mcp-proxy";
import type { RuntimeProcessHandle } from "./process-executor";
import type { ExecutionWorkspaceManager } from "./workspace-manager";

type NativeHome = Awaited<ReturnType<NativeStateHomeManager["acquire"]>>;
type Workspace = Awaited<ReturnType<ExecutionWorkspaceManager["acquire"]>>;

/**
 * What one attempt holds. Each step of the attempt adds its resource as soon
 * as it has it, so that a later failure can still release it.
 */
export interface ExecutionResources {
  readonly leaseToken: string;
  /** Whether the attempt still owns the session. */
  sessionLeased: boolean;
  subscriptionLease?: SubscriptionCredentialLease;
  nativeHome?: NativeHome;
  workspace?: Workspace;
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
  stateHomes: Pick<NativeStateHomeManager, "acquire">;
  workspaces: Pick<ExecutionWorkspaceManager, "acquire">;
}

/** What the provider process of an attempt starts with. */
export interface PreparedProvider {
  launchCredential: Pick<
    AiRuntimeConnectionCredential,
    "connection" | "credential"
  >;
  subscriptionAuthProvider?: "codex" | "claude" | "muse";
  nativeHome: NativeHome;
  workspace: Workspace;
}

/** Prepares the credential, native home and workspace of the provider. */
export async function prepareProvider(
  deps: ProviderPreparationDeps,
  params: {
    execution: AiExecution;
    session: AiExecutionSessionBinding;
    stored: AiRuntimeEncryptedConnectionCredential;
    authenticationRetry: boolean;
    resources: ExecutionResources;
    signal: AbortSignal;
  },
): Promise<PreparedProvider> {
  const { execution, session, resources, signal } = params;
  // Only decrypt after the lease is registered for cleanup. Each
  // attempt gets its own fresh credential, including after a retry.
  if (!session.workspaceId) {
    throw new Error("Provider session has no workspace identity");
  }
  const connectionSecret = deps.storage.decryptConnectionCredential(
    params.stored,
  );
  const subscriptionProvider =
    connectionSecret.connection.provider === "codex" ||
    connectionSecret.connection.provider === "claude" ||
    connectionSecret.connection.provider === "muse"
      ? connectionSecret.connection.provider
      : undefined;
  const prepareNativeHome = async (directory?: string) => {
    resources.nativeHome = await deps.stateHomes.acquire({
      directory,
      sessionId: session.id,
      checkpoint: session.stateBundleId
        ? {
            objectPath: session.stateBundleId,
            generation: session.stateGeneration,
            checksum: session.stateBundleChecksum,
          }
        : undefined,
    });
  };
  const prepareCredentialAndHome = async () => {
    if (
      subscriptionProvider &&
      connectionSecret.connection.authMode === "subscription"
    ) {
      return deps.credentials.acquire({
        userId: execution.userId,
        connectionId: execution.connectionId,
        connectionCredential: connectionSecret,
        prepare: prepareNativeHome,
        forValidation: params.authenticationRetry,
      });
    }
    await prepareNativeHome();
    signal.throwIfAborted();
    if (
      connectionSecret.connection.authMode === "subscription" &&
      !session.stateBundleId
    ) {
      if (!resources.nativeHome)
        throw new Error("Provider native home was not prepared");
      await restoreNativeHomeBundle(
        connectionSecret.credential,
        resources.nativeHome.path,
      );
    }
  };
  // Workspace acquisition clears a session directory, so it must
  // follow the lease. Wait for both resources even if one fails so
  // cleanup cannot race the other acquisition.
  const [providerSetup, workspaceSetup] = await Promise.allSettled([
    prepareCredentialAndHome(),
    deps.workspaces.acquire(execution.request, {
      workspaceId: session.workspaceId,
    }),
  ]);
  if (providerSetup.status === "fulfilled" && providerSetup.value)
    resources.subscriptionLease = providerSetup.value;
  if (workspaceSetup.status === "rejected") {
    if (providerSetup.status === "rejected") {
      throw new AggregateError(
        [providerSetup.reason, workspaceSetup.reason],
        "Provider and workspace preparation failed",
      );
    }
    throw workspaceSetup.reason;
  }
  resources.workspace = workspaceSetup.value;
  if (providerSetup.status === "rejected") throw providerSetup.reason;
  signal.throwIfAborted();
  if (!resources.nativeHome)
    throw new Error("Provider native home was not prepared");
  return {
    launchCredential: resources.subscriptionLease ?? connectionSecret,
    subscriptionAuthProvider: resources.subscriptionLease
      ? subscriptionProvider
      : undefined,
    nativeHome: resources.nativeHome,
    workspace: resources.workspace,
  };
}

/** Stops the provider, then gives back everything that the attempt holds. */
export async function releaseExecutionResources(
  storage: {
    releaseSessionLease(params: SessionLeaseParams): Promise<unknown>;
    revokeMcpTokens(executionId: string): Promise<void>;
  },
  params: {
    executionId: string;
    sessionId: string;
    resources: ExecutionResources;
  },
): Promise<void> {
  const { executionId, resources } = params;
  resources.process?.cancel();
  await resources.process?.wait().catch(() => undefined);
  await resources.mcpProxy?.close().catch(() => undefined);
  if (resources.sessionLeased) {
    await storage
      .releaseSessionLease({
        sessionId: params.sessionId,
        executionId,
        leaseToken: resources.leaseToken,
      })
      .catch(() => undefined);
  }
  await resources.workspace?.dispose().catch(() => undefined);
  await resources.nativeHome?.dispose().catch(() => undefined);
  try {
    if (resources.mcpTokenIssued) {
      await storage.revokeMcpTokens(executionId).catch((error: unknown) => {
        // Report even if closing the lease also fails.
        console.error("Provider MCP token revocation failed", {
          executionId,
          errorType: error instanceof Error ? error.name : typeof error,
        });
        throw new Error("Provider MCP token revocation failed", {
          cause: error,
        });
      });
    }
  } finally {
    await resources.subscriptionLease?.close().catch((closeError) => {
      // Credential capture was already attempted before classifying
      // the outcome. Do not replace that outcome (or its retry).
      if (subscriptionAuthenticationFailure(closeError)) {
        console.warn(
          "[provider-runtime] credential_cleanup_authentication_failed",
          { executionId },
        );
        return;
      }
      throw closeError;
    });
  }
}
