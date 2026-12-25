import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { AiExecutionRequest, AiExecutionResult } from "../../core/types";
import { RuntimeEncryption } from "../../core/utils/encryption";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { codexCapabilities } from "../../provider-adapters/adapters/codex-capabilities";
import type { CreateConnectionParams } from "../../provider-state/types";
import { AiRuntimeStorage } from "../../provider-state/storage/ai-runtime-storage";
import type { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";

export type IsolatedDatabase = Awaited<ReturnType<typeof openIsolatedDatabase>>;

/** What Codex stores after a sign-in with a ChatGPT account. */
export const subscriptionCredential = JSON.stringify({
  version: 1,
  files: [
    {
      path: "auth.json",
      content: btoa(
        JSON.stringify({
          tokens: { access_token: "access", refresh_token: "refresh" },
        }),
      ),
    },
  ],
});

/** A real chat request with its sources, and valid and rejected answers to it. */
export const chatCapture = JSON.parse(
  readFileSync(
    new URL("./__fixtures__/citation-repair-capture.json", import.meta.url),
    "utf8",
  ),
) as {
  request: AiExecutionRequest;
  rejectedAnswer: string;
  validAnswer: string;
};

/**
 * The captured request before admission: without Memex tools, so no MCP
 * proxy starts, and without the session that admission adds.
 */
export function toolFreeRequest(
  overrides: Partial<AiExecutionRequest> = {},
): AiExecutionRequest {
  return {
    ...chatCapture.request,
    sessionBindingId: undefined,
    mcpPolicy: { servers: [], memexGatewayEnabled: false },
    ...overrides,
  };
}

/** The database refuses the matching writes to a table or function. */
export function refuseWrites(
  database: IsolatedDatabase,
  params: {
    target: string;
    matches?: (body: Record<string, unknown>) => boolean;
    times?: number;
    message?: string;
  },
): IsolatedDatabase["answer"] {
  const { target, matches = () => true, message = "refused" } = params;
  let left = params.times ?? Infinity;
  return async (request) => {
    if (
      request.method !== "GET" &&
      new URL(request.url).pathname.endsWith(`/${target}`) &&
      matches((await request.clone().json()) as Record<string, unknown>) &&
      left-- > 0
    )
      return Response.json({ message }, { status: 500 });
    return database.answer(request);
  };
}

export interface StoredRequestOptions {
  request?: Partial<AiExecutionRequest>;
  connection?: Partial<CreateConnectionParams>;
  send?: IsolatedDatabase["answer"];
}

/**
 * A new user with a connection and a chat request, in the database. The
 * Storage sends its requests through `send`. The readers do not use Storage.
 */
export async function createStoredRequest(
  database: IsolatedDatabase,
  options: StoredRequestOptions = {},
) {
  const encryption = new RuntimeEncryption("stored-execution-test");
  const storage = new AiRuntimeStorage({
    db: database.connect(options.send),
    encryption,
  });
  const userId = await database.createUser();
  const connect = async (overrides: Partial<CreateConnectionParams> = {}) => {
    const connection = await runRuntimeEffect(
      storage.createConnection({
        userId,
        provider: "codex",
        authMode: "api_key",
        displayName: "Codex",
        credential: "test-key",
        capabilities: codexCapabilities,
        ...options.connection,
        ...overrides,
      }),
    );
    return connection.id;
  };
  const threadId = randomUUID();
  const request = toolFreeRequest({
    executionId: randomUUID(),
    userId,
    connectionId: await connect(),
    ...options.request,
    metadata: {
      model: chatCapture.request.metadata!.model,
      memexThreadId: threadId,
      ...options.request?.metadata,
    },
  });
  return {
    storage,
    encryption,
    userId,
    request,
    connect,
    /** The next request of the same chat. */
    nextRequest: (overrides: Partial<AiExecutionRequest> = {}) => ({
      ...request,
      executionId: randomUUID(),
      ...overrides,
    }),
    storedExecution: async (executionId = request.executionId) => {
      const [row] = await database.query<{
        status: string;
        error: { code?: string; message: string; retryable?: boolean } | null;
        result: AiExecutionResult | null;
        input: AiExecutionRequest;
      }>(
        "select status, error, result, input from public.ai_runtime_executions where id = $1 and user_id = $2",
        [executionId, userId],
      );
      return row;
    },
    storedEvents: (executionId = request.executionId) =>
      database.query<{ sequence: number; type: string; payload: unknown }>(
        "select sequence::int, event_type as type, payload from public.ai_runtime_events where execution_id = $1 and user_id = $2 order by sequence",
        [executionId, userId],
      ),
    /** The question and the answer, without the progress signals. */
    storedMessages: () =>
      database.query<{ id: string; role: string; content: unknown }>(
        "select id, role, content from public.chat_thread_messages where thread_id = $1 and user_id = $2 and role <> 'signal' order by sequence",
        [threadId, userId],
      ),
    /** The open sessions of the user. */
    storedSessions: () =>
      database.query<{
        id: string;
        generation: number;
        bundle: string | null;
        nativeId: string | null;
      }>(
        `select id, state_generation::int as generation, state_bundle_path as bundle,
           provider_session_id as "nativeId"
         from public.ai_runtime_sessions where user_id = $1 and status <> 'closed'`,
        [userId],
      ),
    storedLeases: () =>
      database.query<{ lease: string | null }>(
        "select lease_token as lease from public.ai_runtime_sessions where user_id = $1",
        [userId],
      ),
  };
}
