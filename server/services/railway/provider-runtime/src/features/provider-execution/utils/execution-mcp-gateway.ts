import { Effect } from "effect";
import type { AiExecution, AiExecutionRequest } from "../../core/types";
import { attempt } from "../../core/utils/attempt";
import type { IssueMcpTokenParams } from "../../provider-state/types";
import type { ExecutionResources } from "./execution-resources";
import { ExecutionMcpProxy } from "./mcp-proxy";
import type {
  ProviderExecutionSourceRegistry,
  RegisteredSourceDelta,
} from "./source-registry";

/**
 * Starts the local proxy to the Memex tools, and returns the MCP policy that
 * lets the provider reach it. The caller must release `resources` afterwards.
 */
export function startMemexGateway(
  deps: {
    storage: { issueMcpToken(params: IssueMcpTokenParams): Promise<string> };
    memexMcpUrl: string;
  },
  params: {
    execution: AiExecution;
    sources: ProviderExecutionSourceRegistry;
    resources: Pick<ExecutionResources, "mcpProxy" | "mcpTokenIssued">;
    onSourceEffect: (effect: RegisteredSourceDelta) => Promise<void>;
  },
): Effect.Effect<AiExecutionRequest["mcpPolicy"], unknown> {
  const { execution, resources } = params;
  const grantedScopes = ["api:read", "api:write"];
  return Effect.gen(function* () {
    const token = yield* attempt(() =>
      deps.storage.issueMcpToken({
        execution,
        scopes: grantedScopes,
      }),
    );
    resources.mcpTokenIssued = true;
    const mcpProxy = yield* ExecutionMcpProxy.start({
      executionId: execution.id,
      upstreamMcpUrl: deps.memexMcpUrl,
      upstreamAuthorization: `Bearer ${token}`,
      grantedScopes,
      registry: params.sources,
      onSourceEffect: params.onSourceEffect,
    });
    resources.mcpProxy = mcpProxy;
    return {
      ...execution.request.mcpPolicy,
      servers: [
        {
          id: "memex",
          name: "Memex",
          transport: "http" as const,
          url: mcpProxy.url,
          enabled: true,
          grantedScopes,
          metadata: {
            headers: {
              Authorization: mcpProxy.authorizationHeader,
            },
          },
        },
      ],
    };
  }).pipe(Effect.uninterruptible);
}
