import { afterAll, beforeAll } from "vitest";
import type { Session } from "@supabase/supabase-js";
import type { AiExecution } from "@app/common/features/ai-runtime/services/types";
import type { AiRuntimeConnection } from "@app/common/features/ai-runtime/types";
import { AiRuntimeClientService } from "@/features/ai-runtime/services/ai-runtime-client-service";
import {
  createServerClient,
  runOnTestServer,
  type setupSharedReadApp,
  takenTestServer,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { createOpenRouterKeys } from "../../../../../../testing/e2e/pglite/openrouter-keys";
import {
  startProviderRuntime,
  type ProviderTurn,
} from "../../../../../../testing/e2e/pglite/provider-runtime";

type ProviderRuntime = Awaited<ReturnType<typeof startProviderRuntime>>;

interface ProviderRun extends ProviderTurn {
  executionId: string;
  threadId: string;
  /** How many views read the events of the run now. */
  connectionCount: () => number;
  status: () => Promise<AiExecution["status"]>;
}

let runtime: ProviderRuntime | undefined;

/**
 * Sends the messages of this file to the real provider runtime, on the database
 * of the test server. Call it at the top level of the test file.
 */
export function runOnProviderRuntime(): void {
  runOnTestServer();
  beforeAll(async () => {
    runtime = await startProviderRuntime(takenTestServer());
  }, 120_000);
  afterAll(() => runtime?.stop());
}

/**
 * The first account saves its OpenRouter key on the server and reads its
 * connections from the real provider runtime, which it reaches only while
 * `network.isOnline`.
 */
export function connectOpenRouterKeys({
  cloud,
  first,
  services,
}: Pick<
  Awaited<ReturnType<typeof setupSharedReadApp>>,
  "cloud" | "first" | "services"
>) {
  if (!runtime)
    throw new Error("The test file does not call runOnProviderRuntime");
  const { origin, fetch: send } = runtime;
  const network = { isOnline: true };
  services.aiRuntime = new AiRuntimeClientService({
    baseUrl: origin,
    getAccessToken: async () => first.access_token,
    fetch: async (input, init) => {
      if (!network.isOnline) throw new TypeError("Failed to fetch");
      return send(input, init);
    },
  });
  const manageKey = createOpenRouterKeys({
    db: createServerClient() as never,
    runtime,
  });
  cloud.setMockResponse("manage-openrouter-key", ((
    input: Parameters<typeof manageKey>[1],
  ) => manageKey(first.user.id, input)) as never);
  return network;
}

/** The provider runtime as the account of `session` reaches it. */
export async function connectProviderRuntime(session: Session) {
  if (!runtime)
    throw new Error("The test file does not call runOnProviderRuntime");
  const { origin, nextTurn, fetch: send } = runtime;
  const runs: ProviderRun[] = [];
  const connections = new Map<string, Set<ReadableStream>>();
  const { sql } = takenTestServer();

  /** Counts a view until it leaves or until the run ends. */
  const watch = (executionId: string, response: Response) => {
    const views = connections.get(executionId) ?? new Set();
    connections.set(executionId, views);
    const reader = response.body!.getReader();
    const body = new ReadableStream<Uint8Array>({
      pull: async (controller) => {
        try {
          const { done, value } = await reader.read();
          if (!done) return controller.enqueue(value);
          controller.close();
        } catch (error) {
          controller.error(error);
        }
        views.delete(body);
      },
      cancel: (reason) => {
        views.delete(body);
        return reader.cancel(reason);
      },
    });
    views.add(body);
    return new Response(body, response);
  };

  const addRun = async (response: Response) => {
    const { execution } = (await response.clone().json()) as {
      execution: AiExecution;
    };
    const { id } = execution;
    runs.push({
      ...(await nextTurn()),
      executionId: id,
      threadId: String(execution.request.metadata?.memexThreadId),
      connectionCount: () => connections.get(id)?.size ?? 0,
      status: async () => {
        const { rows } = await sql.query<Pick<AiExecution, "status">>(
          "select status from public.ai_runtime_executions where id = $1",
          [id],
        );
        return rows[0].status;
      },
    });
  };

  const answer = async (request: Request): Promise<Response> => {
    const { pathname } = new URL(request.url);
    const [name, parent] = pathname.split("/").toReversed();
    const response = await send(`${origin}${pathname}`, {
      method: request.method,
      headers: request.headers,
      body: request.body ? await request.text() : undefined,
      signal: request.signal,
    });
    if (!response.ok) return response;
    if (name === "executions") await addRun(response);
    return name === "stream" ? watch(parent, response) : response;
  };

  const connected = await answer(
    new Request(`${origin}/connections/api-key`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${session.access_token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ provider: "codex", apiKey: "test-key" }),
    }),
  );
  if (!connected.ok)
    throw new Error(`No provider connection: ${await connected.text()}`);
  const { connection } = (await connected.json()) as {
    connection: AiRuntimeConnection;
  };
  return { answer, connection, runs, readOutput: runtime.readOutput };
}
