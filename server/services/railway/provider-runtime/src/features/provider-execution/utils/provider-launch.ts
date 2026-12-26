import { Effect } from "effect";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import type { AiExecution, AiExecutionSessionBinding } from "../../core/types";
import { attempt } from "../../core/utils/attempt";
import type { ProviderAdapterRegistryInterface } from "../../provider-adapters/types";
import type { AiRuntimeEncryptedConnectionCredential } from "../../provider-state/types";
import type { ExecutionLatencyRecorder } from "./execution-latency";
import { startMemexGateway } from "./execution-mcp-gateway";
import {
  prepareProvider,
  type ExecutionResources,
  type PreparedProvider,
  type ProviderPreparationDeps,
} from "./execution-resources";
import type { ActiveExecution } from "./provider-output";
import type { ProviderProcessRunner } from "./provider-process-runner";
import type {
  ProviderExecutionSourceRegistry,
  RegisteredSourceDelta,
} from "./source-registry";

const PROCESS_TIMEOUT_MS = 30 * 60_000;

type GatewayDeps = Parameters<typeof startMemexGateway>[0];

export interface ProviderLaunchDeps extends ProviderPreparationDeps {
  storage: ProviderPreparationDeps["storage"] & GatewayDeps["storage"];
  memexMcpUrl: GatewayDeps["memexMcpUrl"];
  adapters: Pick<ProviderAdapterRegistryInterface, "get">;
  processes: ProviderProcessRunner;
}

/** Prepares the provider of an attempt, and starts its process. */
export function launchProvider(
  deps: ProviderLaunchDeps,
  params: {
    execution: AiExecution;
    session: AiExecutionSessionBinding;
    stored: AiRuntimeEncryptedConnectionCredential;
    sources: ProviderExecutionSourceRegistry;
    authenticationRetry: boolean;
    resources: ExecutionResources;
    latency: Pick<ExecutionLatencyRecorder, "record">;
    onSourceEffect: (effect: RegisteredSourceDelta) => Promise<void>;
    assertNotCancelled: () => void;
    verifyConnection: () => Effect.Effect<void, unknown>;
    signal: AbortSignal;
    /** Ends the preparation. A started process gets its own Stop. */
    stopSignal: AbortSignal;
  },
): Effect.Effect<
  {
    active: ActiveExecution;
    provider: PreparedProvider;
    startedAt: number;
    timeoutMs: number;
  },
  unknown
> {
  const { execution, session, resources, sources, signal } = params;
  return Effect.gen(function* () {
    const provider = yield* prepareProvider(deps, {
      ...params,
      signal: combineSignals(signal, params.stopSignal),
    });
    yield* attempt(params.assertNotCancelled);
    const adapter = yield* Effect.try({
      try: () => deps.adapters.get(execution.provider),
      catch: (error) => error,
    });
    let launchExecution = {
      ...execution,
      request: {
        ...execution.request,
        sourcePackets: sources.packets,
      },
    };
    if (execution.request.mcpPolicy.memexGatewayEnabled) {
      const mcpPolicy = yield* startMemexGateway(deps, params);
      launchExecution = {
        ...launchExecution,
        request: { ...launchExecution.request, mcpPolicy },
      };
    }
    // Native home restoration, refresh and MCP setup can all take time.
    yield* attempt(() => signal.throwIfAborted());
    yield* params.verifyConnection();
    yield* attempt(() => signal.throwIfAborted());
    const { launchCredential, nativeHome, workspace } = provider;
    const protocol = yield* Effect.try({
      try: () =>
        adapter.createSession({
          connection: launchCredential.connection,
          execution: launchExecution,
          session,
          nativeHome: nativeHome.path,
          workspace: workspace.path,
          credential: launchCredential.credential,
        }),
      catch: (error) => error,
    });
    yield* attempt(params.assertNotCancelled);
    const startedAt = performance.now();
    params.latency.record("provider_start");
    const process = yield* deps.processes.start({
      executionId: execution.id,
      userId: execution.userId,
      provider: execution.provider,
      nativeHome: nativeHome.path,
      process: {
        ...protocol.launchSpec,
        signal: resources.subscriptionLease
          ? combineSignals(signal, resources.subscriptionLease.signal)
          : signal,
      },
      timeoutMs: PROCESS_TIMEOUT_MS,
    });
    resources.process = process;
    return {
      active: { execution, protocol, process },
      provider,
      startedAt,
      timeoutMs: PROCESS_TIMEOUT_MS,
    };
  });
}
