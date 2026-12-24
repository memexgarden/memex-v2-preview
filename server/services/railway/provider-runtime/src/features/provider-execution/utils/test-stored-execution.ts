import { randomUUID } from "node:crypto";
import type { AiExecutionRequest } from "../../core/types";
import { RuntimeEncryption } from "../../core/utils/encryption";
import type { CreateConnectionParams } from "../../provider-state/types";
import { AiRuntimeStorage } from "../../provider-state/storage/ai-runtime-storage";
import type { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";
import {
  chatCapture,
  CODEX_CAPABILITIES,
  toolFreeRequest,
} from "./test-execution-coordinator-scenario";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";

type IsolatedDatabase = Awaited<ReturnType<typeof openIsolatedDatabase>>;

/**
 * A new user with a connection and a chat request, in the database. The
 * Storage sends its requests through `send`. The readers do not use Storage.
 */
export async function createStoredRequest(
  database: IsolatedDatabase,
  options: {
    request?: Partial<AiExecutionRequest>;
    connection?: Partial<CreateConnectionParams>;
    send?: IsolatedDatabase["answer"];
  } = {},
) {
  const storage = new AiRuntimeStorage({
    db: database.connect(options.send),
    encryption: new RuntimeEncryption("stored-execution-test"),
  });
  const userId = await database.createUser();
  const connect = async () => {
    const connection = await runRuntimeEffect(
      storage.createConnection({
        userId,
        provider: "codex",
        authMode: "api_key",
        displayName: "Codex",
        credential: "test-key",
        capabilities: CODEX_CAPABILITIES,
        ...options.connection,
      }),
    );
    return connection.id;
  };
  const threadId = randomUUID();
  const request = toolFreeRequest({
    executionId: randomUUID(),
    userId,
    connectionId: await connect(),
    metadata: {
      model: chatCapture.request.metadata!.model,
      memexThreadId: threadId,
    },
    ...options.request,
  });
  return {
    storage,
    userId,
    request,
    connect,
    storedExecution: async (executionId = request.executionId) => {
      const [row] = await database.query<{
        status: string;
        error: { code?: string; message: string; retryable?: boolean } | null;
      }>(
        "select status, error from public.ai_runtime_executions where id = $1 and user_id = $2",
        [executionId, userId],
      );
      return row;
    },
    storedEvents: (executionId = request.executionId) =>
      database.query<{ sequence: number; type: string }>(
        "select sequence::int, event_type as type from public.ai_runtime_events where execution_id = $1 and user_id = $2 order by sequence",
        [executionId, userId],
      ),
    /** The question and the answer, without the progress signals. */
    storedMessages: () =>
      database.query<{ role: string; content: unknown }>(
        "select role, content from public.chat_thread_messages where thread_id = $1 and user_id = $2 and role <> 'signal' order by sequence",
        [threadId, userId],
      ),
    storedLeases: () =>
      database.query<{ lease: string | null }>(
        "select lease_token as lease from public.ai_runtime_sessions where user_id = $1",
        [userId],
      ),
  };
}
