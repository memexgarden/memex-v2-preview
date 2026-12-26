import { chmodSync } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Scope } from "effect";
import { onTestFinished, vi } from "vitest";
import type { AiExecutionEvent, AiExecutionRequest } from "../../core/types";
import {
  createRuntimeScope,
  runRuntimeEffect,
} from "../../core/utils/runtime-scope";
import { ProviderAdapterRegistry } from "../../provider-adapters/adapters/adapter-registry";
import { CodexAppServerAdapter } from "../../provider-adapters/adapters/codex-app-server-adapter";
import type { ProviderProcessAdapter } from "../../provider-adapters/types";
import { AiRuntimeStorage } from "../../provider-state/storage/ai-runtime-storage";
import { CodexSessionStateStorage } from "../../provider-state/storage/codex-session-state-storage";
import { DurableEventPublisher } from "../../provider-state/utils/append-only-event-publisher";
import { SubscriptionCredentialFiles } from "../../provider-state/utils/subscription-credential-files";
import { SubscriptionCredentialLogic } from "../../subscription-auth/logic/subscription-credential-logic";
import { SubscriptionTokenRefreshService } from "../../subscription-auth/services/subscription-token-refresh-service";
import { ChatIndexingService } from "../services/chat-indexing-service";
import type { ExecutionCapacity } from "./execution-capacity";
import { ExecutionCoordinator } from "./execution-coordinator";
import { RailwayProviderProcessRunner } from "./provider-process-runner";
import {
  CodexProcessExecutor,
  type CodexTurn,
  type Frame,
} from "./test-codex-process";
import { openHomes } from "./test-native-homes";
import {
  createStoredRequest,
  type IsolatedDatabase,
  type StoredRequestOptions,
} from "./test-stored-execution";
import { ExecutionWorkspaceManager } from "./workspace-manager";

type StoredRequest = Awaited<ReturnType<typeof createStoredRequest>>;

/**
 * One line for a write. Reads and the renewals of a lease return nothing,
 * because the runtime repeats them.
 */
async function describeWrite(request: Request): Promise<string | undefined> {
  if (request.method === "GET") return undefined;
  const name = new URL(request.url).pathname.split("/").at(-1)!;
  const body = JSON.parse((await request.text()) || "{}");
  switch (name) {
    case "append_ai_runtime_event": {
      const { status } = body.p_payload;
      return `event ${body.p_event_type}${status ? ` ${status}` : ""}`;
    }
    case "ai_runtime_executions":
      return `execution ${body.status}`;
    case "persist_ai_runtime_chat_state":
      return `chat ${body.p_idempotency_key.split(":").at(-1)}`;
    case "ai_runtime_sessions":
      if (request.method === "POST") return "session created";
      return body.lease_token === null ? "session released" : "session claim";
    case "acquire_ai_runtime_session_lease":
      return undefined;
    default:
      return name;
  }
}

/** A folder for the homes, workspaces and logins of the runs of one test. */
async function openRunFiles(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "memex-run-"));
  vi.stubEnv("TMPDIR", root);
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    chmodSync(root, 0o700);
    await rm(root, { recursive: true, force: true });
  });
  return root;
}

/** The HTTP side of the object storage. It keeps the saved states. */
function createObjectStorage(
  objects: Map<string, string>,
  log: string[],
): typeof fetch {
  return async (url, init) => {
    const key = String(url);
    if (init?.method === "POST") {
      objects.set(key, String(init.body));
      log.push("state saved");
      return Response.json({});
    }
    const object = objects.get(key);
    return object === undefined
      ? Response.json({ message: "Object not found" }, { status: 404 })
      : new Response(object);
  };
}

/** The server of the Memex tools. It gives each request the same answer. */
export async function serveMemexTools(status: number, body: object) {
  const authorizations: (string | undefined)[] = [];
  const server = createServer((request, response) => {
    authorizations.push(request.headers.authorization);
    request.resume();
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  const { port } = server.address() as AddressInfo;
  return { memexMcpUrl: `http://127.0.0.1:${port}/mcp-server`, authorizations };
}

export interface CoordinatorOptions extends StoredRequestOptions {
  /** One script for each Codex process, from the start of its turn. */
  turns?: (CodexTurn | undefined)[];
  /** The recorded output of a run, for the adapter of its provider. */
  replay?: Frame[];
  adapter?: ProviderProcessAdapter;
  onProcessStart?: () => Promise<void>;
  capacity?: ExecutionCapacity;
  processScope?: Scope.Scope;
  /** Answers the requests for saved states. */
  objectStorage?: typeof fetch;
  memexMcpUrl?: string;
  /** The rows of another replica, which this one shares. */
  stored?: StoredRequest;
}

/**
 * The coordinator of a runtime with its real parts and a real database. Only
 * outside services are scripted: Codex, the object storage and the server that
 * indexes chats. `log` has what reached them and the database, in order, and
 * what clients received.
 */
export async function setupCoordinator(
  database: IsolatedDatabase,
  options: CoordinatorOptions = {},
) {
  const log: string[] = [];
  const send = options.send ?? database.answer;
  const stored =
    options.stored ?? (await createStoredRequest(database, options));
  const { request, userId, encryption } = stored;
  const storage = new AiRuntimeStorage({
    encryption,
    db: database.connect(async (sent) => {
      const written = describeWrite(sent.clone());
      const answer = await send(sent);
      const line = await written;
      if (answer.ok && line) log.push(line);
      return answer;
    }),
  });
  const files = await openRunFiles();
  const executor = new CodexProcessExecutor({
    log,
    turns: options.turns,
    replay: options.replay,
    onStart: options.onProcessStart,
  });
  const savedStates = new Map<string, string>();
  const events = new DurableEventPublisher(
    storage,
    createRuntimeScope({ parent: options.processScope }),
  );
  const live: AiExecutionEvent[] = [];
  events.subscribe(request.executionId, (event) => {
    live.push(event);
    log.push(`client ${event.type}`);
  });
  const indexedChats: unknown[] = [];
  const coordinator = new ExecutionCoordinator(
    storage,
    new ProviderAdapterRegistry([
      options.adapter ??
        new CodexAppServerAdapter("codex", new CodexSessionStateStorage()),
    ]),
    new RailwayProviderProcessRunner(executor),
    openHomes(options.objectStorage ?? createObjectStorage(savedStates, log)),
    new ExecutionWorkspaceManager(files),
    events,
    options.memexMcpUrl ?? "http://127.0.0.1:9/mcp-server",
    new SubscriptionCredentialLogic({
      storage,
      files: new SubscriptionCredentialFiles(files, encryption),
      refresher: new SubscriptionTokenRefreshService({
        processes: executor,
        codexCommand: "codex",
      }),
    }),
    new ChatIndexingService({
      fetch: async (_url, init) => {
        indexedChats.push({
          userId: new Headers(init?.headers).get("x-memex-user-id"),
          ...JSON.parse(String(init?.body)),
        });
        return Response.json({});
      },
      apiUrl: "http://functions.test",
      internalServiceToken: "test-token",
    }),
    options.capacity,
    options.processScope,
  );
  /** Waits until no run, session or admission is left. */
  const settle = async () => {
    while (coordinator.hasActiveExecutions()) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  const create = (executionRequest: AiExecutionRequest = request) =>
    coordinator.create(userId, executionRequest);
  return {
    ...stored,
    storage,
    coordinator,
    events,
    log,
    live,
    indexedChats,
    launches: executor.launches,
    processes: executor.processes,
    files,
    /** The address and the encrypted content of each saved state. */
    savedStates,
    /** The homes and workspaces that are on the disk. */
    openFiles: () => readdir(files),
    settle,
    create,
    /** Starts the run, and gives its process when the turn runs. */
    start: async (executionRequest?: AiExecutionRequest) => {
      const before = executor.processes.length;
      await create(executionRequest);
      await vi.waitUntil(() => executor.processes.length > before, {
        timeout: 10_000,
      });
      return executor.processes[before];
    },
    run: async (executionRequest?: AiExecutionRequest) => {
      const execution = await create(executionRequest);
      await settle();
      return execution;
    },
    stop: (owner = userId, executionId = request.executionId) =>
      runRuntimeEffect(coordinator.cancel(owner, executionId)),
  };
}
