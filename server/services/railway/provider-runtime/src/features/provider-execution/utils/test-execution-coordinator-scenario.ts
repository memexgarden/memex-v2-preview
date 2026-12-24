import { readFileSync } from "node:fs";
import { Effect, type Scope } from "effect";
import type {
  AiExecution,
  AiExecutionEvent,
  AiExecutionEventPayload,
  AiExecutionRequest,
  AiExecutionSessionBinding,
  AiRuntimeConnection,
} from "../../core/types";
import { attempt } from "../../core/utils/attempt";
import type { AiRuntimeStorage } from "../../provider-state/storage/ai-runtime-storage";
import { ProviderAdapterRegistry } from "../../provider-adapters/adapters/adapter-registry";
import { DurableEventPublisher } from "../../provider-state/utils/append-only-event-publisher";
import { ExecutionCapacity } from "./execution-capacity";
import { ExecutionCoordinator } from "./execution-coordinator";
import type { ProviderProcessRunner } from "./provider-process-runner";
import type { ExecutionWorkspaceManager } from "./workspace-manager";
import type {
  RuntimeOutputLine,
  RuntimeProcessExit,
  RuntimeProcessHandle,
} from "../types";
import type {
  ProviderFrameResult,
  ProviderLaunchContext,
  ProviderProtocolSession,
} from "../../provider-adapters/types";

type Params = Record<string, unknown>;
type CoordinatorParameters = ConstructorParameters<typeof ExecutionCoordinator>;
type StorageOperations = CoordinatorParameters[0] &
  ConstructorParameters<typeof DurableEventPublisher>[0];
type StorageAnswers = Partial<
  Record<keyof StorageOperations, (...args: never[]) => unknown>
>;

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

/** Plays one provider process. Each frame is already a parsed frame result. */
export class ScriptedProcess implements RuntimeProcessHandle {
  readonly written: unknown[] = [];
  private readonly queue: RuntimeOutputLine[] = [];
  private notify?: () => void;
  private exit?: RuntimeProcessExit;
  private resolveExit!: (exit: RuntimeProcessExit) => void;
  private readonly exited = new Promise<RuntimeProcessExit>((resolve) => {
    this.resolveExit = resolve;
  });

  constructor(
    readonly context: ProviderLaunchContext,
    private readonly log: string[],
  ) {}

  readonly output: AsyncIterable<RuntimeOutputLine> = {
    [Symbol.asyncIterator]: () => ({
      next: async () => {
        while (this.queue.length === 0 && !this.exit) {
          await new Promise<void>((resolve) => {
            this.notify = resolve;
          });
        }
        const value = this.queue.shift();
        return value
          ? { value, done: false }
          : { value: undefined, done: true };
      },
    }),
  };

  frame(frame: Partial<ProviderFrameResult>): void {
    this.line("stdout", JSON.stringify({ events: [], ...frame }));
  }

  events(...events: AiExecutionEventPayload[]): void {
    this.frame({ events });
  }

  answer(text: string): void {
    this.frame({
      events: [
        { type: "message_delta", messageId: "answer", text },
        { type: "message_completed", messageId: "answer", text },
      ],
      nativeSessionId: "native-2",
      terminalStatus: "completed",
    });
  }

  line(channel: RuntimeOutputLine["channel"], line: string): void {
    this.queue.push({ channel, line });
    this.notify?.();
  }

  end(code: number | null, timedOut = false): void {
    if (this.exit) return;
    this.exit = { code, signal: null, timedOut };
    this.notify?.();
    this.resolveExit(this.exit);
  }

  write(message: unknown): void {
    this.written.push(message);
    this.log.push(`process.write ${JSON.stringify(message)}`);
  }

  writeInput(): void {}

  cancel(): void {
    if (!this.exit) this.log.push("process.cancel");
    this.end(143);
  }

  wait(): Promise<RuntimeProcessExit> {
    return this.exited;
  }
}

type Turn = (process: ScriptedProcess) => void | Promise<void>;

/** What an operation did, in one line, for the calls whose values matter. */
function describeCall(name: string, params: Params): string {
  if (name === "appendEvent") {
    const payload = params.payload as AiExecutionEventPayload;
    return payload.type === "status"
      ? `event status ${payload.status}`
      : `event ${payload.type}`;
  }
  if (name === "updateExecution") return `storage.${name} ${params.status}`;
  if (name === "persistChatExecution") {
    return `storage.${name} ${params.persistencePhase}`;
  }
  return `storage.${name}`;
}

export const CODEX_CAPABILITIES = {
  provider: "codex",
  supportsSessionResume: true,
  supportsShell: false,
  supportsFilesystem: false,
  sessionStateMode: "encrypted_bundle",
  runtimeVersion: "runtime-1",
  adapterVersion: "adapter-1",
} as AiExecution["capabilities"];

/**
 * The coordinator with the real event publisher, capacity and MCP proxy.
 * Homes, workspaces, credentials and processes only record calls, as does the
 * Storage unless the test gives a real one.
 */
export function setupCoordinator(
  options: {
    request?: AiExecutionRequest;
    authMode?: AiRuntimeConnection["authMode"];
    session?: Partial<AiExecutionSessionBinding>;
    connection?: Partial<AiRuntimeConnection>;
    turns?: Turn[];
    storage?: StorageAnswers;
    /** Runs each call against the database instead of an answer above. */
    realStorage?: AiRuntimeStorage;
    protocol?: Partial<ProviderProtocolSession>;
    capacity?: ExecutionCapacity;
    /** Runs while the provider process starts, before the run is active. */
    onProcessStart?: () => Promise<void>;
    onWorkspaceAcquire?: () => Promise<void>;
    closeCredential?: () => Promise<void>;
    processScope?: Scope.Scope;
    /** Real owners of files, instead of the ones below that only record. */
    stateHomes?: CoordinatorParameters[3];
    workspaces?: ExecutionWorkspaceManager;
    credentials?: CoordinatorParameters[7];
  } = {},
) {
  const request = options.request ?? toolFreeRequest();
  const log: string[] = [];
  const calls: { name: string; params: Params }[] = [];
  const processes: ScriptedProcess[] = [];
  const signals: AbortSignal[] = [];
  const now = "2026-12-08T09:00:00.000Z";
  const capabilities = CODEX_CAPABILITIES;
  const { realStorage } = options;
  const connection = {
    id: request.connectionId,
    userId: request.userId,
    provider: "codex",
    authMode: options.authMode ?? "api_key",
    status: "connected",
    capabilities,
    ...options.connection,
  } as AiRuntimeConnection;
  const session = {
    id: "session-1",
    userId: request.userId,
    connectionId: request.connectionId,
    memexThreadId: request.metadata?.memexThreadId,
    provider: "codex",
    nativeSessionId: "native-1",
    stateMode: "encrypted_bundle",
    stateGeneration: 2,
    conversationRevision: 1,
    workspaceId: "workspace-1",
    capabilities,
    ...options.session,
  } as unknown as AiExecutionSessionBinding;
  const toExecution = (executionRequest: AiExecutionRequest): AiExecution => ({
    id: executionRequest.executionId,
    userId: executionRequest.userId,
    connectionId: executionRequest.connectionId,
    provider: "codex",
    taskKind: executionRequest.taskKind,
    status: "queued",
    request: executionRequest,
    capabilities,
    lastEventSequence: 0,
    createdAt: now,
    updatedAt: now,
  });
  const credential = { connection, credential: "test-key" };
  const eventCounts = new Map<string, number>();
  const answers: Record<string, (...args: never[]) => unknown> = {
    getConnection: () => connection,
    resolveSession: () => session,
    listConversationTurns: () => [],
    createExecution: (params: { request: AiExecutionRequest }) =>
      toExecution(params.request),
    restartConversation: (params: { request: AiExecutionRequest }) => ({
      session,
      execution: toExecution(params.request),
      created: true,
    }),
    getAuthorizedConnectionOwners: () =>
      new Map([[connection.id, connection.userId]]),
    listCancelledExecutions: () => [],
    issueMcpToken: () => "run-token",
    appendEvent: (params: {
      execution: AiExecution;
      payload: AiExecutionEventPayload;
    }) => {
      const executionId = params.execution.id;
      const sequence = (eventCounts.get(executionId) ?? 0) + 1;
      eventCounts.set(executionId, sequence);
      return { sequence, executionId, ...params.payload };
    },
    ...options.storage,
  };
  const storage = new Proxy({} as StorageOperations, {
    get: (_target, property) => {
      const name = String(property);
      // The credential is decrypted in process: the one synchronous call.
      if (name === "decryptConnectionCredential")
        return (...args: Parameters<AiRuntimeStorage[typeof name]>) =>
          realStorage?.decryptConnectionCredential(...args) ?? credential;
      const record = (args: never[]) => {
        const params = (
          args[0] && typeof args[0] === "object" ? args[0] : { args }
        ) as Params;
        calls.push({ name, params });
        log.push(describeCall(name, params));
      };
      if (realStorage)
        return (...args: never[]) => {
          record(args);
          return Reflect.apply(
            Reflect.get(realStorage, name),
            realStorage,
            args,
          );
        };
      const call = async (...args: never[]) => {
        record(args);
        return answers[name]?.(...args);
      };
      return name === "getExecution" || name === "listEvents"
        ? (...args: never[]) =>
            Effect.tryPromise({
              try: () => call(...args),
              catch: (error) => error,
            })
        : call;
    },
  });
  const events = new DurableEventPublisher(storage);
  const live: AiExecutionEvent[] = [];
  events.subscribe(request.executionId, (event) => live.push(event));

  const home = {
    path: "/homes/run",
    capture: (generation: number, excluded?: readonly string[]) =>
      Effect.sync(() => {
        log.push(
          `home.capture ${generation} without ${excluded?.join() ?? "-"}`,
        );
        return { objectPath: "bundles/3", checksum: "checksum-3", generation };
      }),
    dispose: Effect.sync(() => void log.push("home.dispose")),
  };
  const leaseController = new AbortController();
  const credentials = {
    acquire: async (params: {
      prepare?: (path: string) => Promise<void>;
      forValidation?: boolean;
    }) => {
      log.push(
        `credential.acquire${params.forValidation ? " to validate" : ""}`,
      );
      await params.prepare?.("/homes/subscription");
      const record = (name: string) => async () =>
        void log.push(`credential.${name}`);
      return {
        ...credential,
        path: "/homes/subscription",
        signal: leaseController.signal,
        flush: record("flush"),
        confirmValidation: record("confirmValidation"),
        requireReauthentication: record("requireReauthentication"),
        close: async () => {
          log.push("credential.close");
          await options.closeCredential?.();
        },
      };
    },
    shutdown: () => void log.push("credential.shutdown"),
  } as unknown as CoordinatorParameters[7];

  let context!: ProviderLaunchContext;
  const adapters = new ProviderAdapterRegistry([
    {
      provider: "codex",
      capabilities,
      createSession: (launchContext) => {
        context = launchContext;
        return {
          launchSpec: { command: "codex", args: [], cwd: "/", env: {} },
          handleFrame: (frame) => frame as ProviderFrameResult,
          encodeApproval: (decision) => ({ approval: decision.decision }),
          prepareSteer: async (text) => ({ command: { steer: text } }),
          encodeCancel: () => ({ cancel: true }),
          ...options.protocol,
        };
      },
    },
  ]);
  const processRunner = {
    start: (spec) =>
      attempt(async () => {
        log.push("process.start");
        if (spec.process.signal) signals.push(spec.process.signal);
        await options.onProcessStart?.();
        const process = new ScriptedProcess(context, log);
        processes.push(process);
        // As the process executor does, an aborted run ends its process.
        spec.process.signal?.addEventListener("abort", () => process.cancel());
        const turn = options.turns?.[processes.length - 1];
        void Promise.resolve().then(() => turn?.(process));
        return process;
      }),
  } as ProviderProcessRunner;
  const indexedChats: { userId: string; threadId: string }[] = [];
  const coordinator = new ExecutionCoordinator(
    storage,
    adapters,
    processRunner,
    options.stateHomes ??
      ({
        acquire: () =>
          Effect.sync(() => {
            log.push("home.acquire");
            return home;
          }),
      } as unknown as CoordinatorParameters[3]),
    options.workspaces ??
      ({
        acquire: () =>
          attempt(async () => {
            if (options.onWorkspaceAcquire) await options.onWorkspaceAcquire();
            log.push("workspace.acquire");
            return {
              path: "/workspaces/run",
              dispose: Effect.sync(() => void log.push("workspace.dispose")),
            };
          }),
      } as unknown as ExecutionWorkspaceManager),
    events,
    "http://127.0.0.1:9/mcp-server",
    options.credentials ?? credentials,
    {
      start: (chat) => {
        log.push("chat.index");
        indexedChats.push(chat);
      },
      settled: async () => undefined,
    },
    options.capacity,
    options.processScope,
  );
  const lastCall = (name: keyof StorageOperations) =>
    calls.findLast((call) => call.name === name)?.params;
  /** Waits until no run, session or admission is left. */
  const settle = async () => {
    while (coordinator.hasActiveExecutions()) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  return {
    coordinator,
    events,
    request,
    connection,
    session,
    log,
    calls,
    live,
    indexedChats,
    processes,
    signals,
    lastCall,
    settle,
    create: (executionRequest: AiExecutionRequest = request) =>
      coordinator.create(request.userId, executionRequest),
    run: async () => {
      const execution = await coordinator.create(request.userId, request);
      await settle();
      return execution;
    },
  };
}
