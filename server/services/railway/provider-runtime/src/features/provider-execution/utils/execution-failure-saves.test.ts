import { randomUUID } from "node:crypto";
import { chmodSync, existsSync } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { Effect } from "effect";
import { ObjectStorageService } from "@app/common/features/object-storage/services/object-storage-service";
import { RuntimeEncryption } from "../../core/utils/encryption";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { NativeStateHomeManager } from "../../provider-state/utils/native-state-home";
import { ObjectStorageNativeStateCheckpointStore } from "../../provider-state/utils/object-storage-state-checkpoint-store";
import { SubscriptionCredentialFiles } from "../../provider-state/utils/subscription-credential-files";
import { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";
import { SubscriptionCredentialLogic } from "../../subscription-auth/logic/subscription-credential-logic";
import {
  chatCapture,
  setupCoordinator,
  type ScriptedProcess,
} from "./test-execution-coordinator-scenario";
import { createStoredRequest } from "./test-stored-execution";
import { ExecutionWorkspaceManager } from "./workspace-manager";

// Each test uses a real database, which is slow on a loaded machine.
vi.setConfig({ testTimeout: 20_000 });

const encryption = new RuntimeEncryption("execution-failure-saves");
let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;
let root: string;

beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);
afterAll(() => database?.close());

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "memex-run-failure-"));
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  chmodSync(root, 0o700);
  await rm(root, { recursive: true, force: true });
});

/** The database refuses the matching writes, at most `times` times. */
function refuse(
  table: string,
  matches: (body: Record<string, unknown>) => boolean,
  times = Infinity,
) {
  let left = times;
  return async (request: Request) => {
    if (request.method !== "GET" && request.url.includes(table)) {
      const body = (await request.clone().json()) as Record<string, unknown>;
      if (matches(body) && left-- > 0)
        return Response.json({ message: "refused" }, { status: 500 });
    }
    return database.answer(request);
  };
}

const crash = (process: ScriptedProcess) => process.end(1);
const answer = (process: ScriptedProcess) =>
  process.answer(chatCapture.validAnswer);

type StoredOptions = NonNullable<Parameters<typeof createStoredRequest>[1]>;
type Options = Omit<
  NonNullable<Parameters<typeof setupCoordinator>[0]>,
  "connection"
> &
  StoredOptions;

async function setup({ request, send, connection, ...options }: Options) {
  const stored = await createStoredRequest(database, {
    request,
    send,
    connection,
  });
  return {
    ...stored,
    ...setupCoordinator({
      ...options,
      request: stored.request,
      realStorage: stored.storage,
    }),
  };
}

const subscriptionCredential = JSON.stringify({
  version: 1,
  files: [
    {
      path: "auth.json",
      content: Buffer.from(
        JSON.stringify({
          tokens: { access_token: "access", refresh_token: "refresh" },
        }),
      ).toString("base64"),
    },
  ],
});

/** A run whose credential has its real owner, with its files in `root`. */
async function setupSubscription(options: Options) {
  const owner = Promise.withResolvers<SubscriptionCredentialLogic>();
  const scenario = await setup({
    ...options,
    connection: {
      authMode: "subscription",
      credential: subscriptionCredential,
    },
    credentials: {
      acquire: async (params) =>
        (await owner.promise).acquire({ ...params, forValidation: true }),
      shutdown: () => undefined,
    },
  });
  owner.resolve(
    new SubscriptionCredentialLogic({
      storage: scenario.storage,
      files: new SubscriptionCredentialFiles(root, encryption),
      refresher: { refresh: vi.fn() },
    }),
  );
  return scenario;
}

/** The real homes, with their saved state in an object storage. */
const openHomes = (fetch: typeof globalThis.fetch) =>
  new NativeStateHomeManager(
    new ObjectStorageNativeStateCheckpointStore(
      (signal) =>
        new ObjectStorageService({
          publicOrigin: "http://storage.test",
          serviceKey: "key",
          fetch: (input, init) => fetch(input, { ...init, signal }),
        }),
      encryption,
    ),
  );

/** The session of the next run gets a state that the run has to restore. */
async function saveSessionState({
  storage,
  userId,
  request,
}: Awaited<ReturnType<typeof setup>>) {
  const connection = await runRuntimeEffect(
    storage.getConnection(userId, request.connectionId),
  );
  const session = await runRuntimeEffect(
    storage.createSession({ userId, connection, request }),
  );
  await database.query(
    "update public.ai_runtime_sessions set state_bundle_path = 'saved/1', state_generation = 1 where id = $1",
    [session.id],
  );
}

describe("The end of a provider run whose clean-up fails", () => {
  const isRelease = (body: Record<string, unknown>) =>
    body.lease_token === null;

  it("gives the session back after the first release fails", async () => {
    const scenario = await setup({
      turns: [crash],
      send: refuse("/ai_runtime_sessions", isRelease, 1),
    });
    await scenario.run();
    expect(await scenario.storedLeases()).toEqual([{ lease: null }]);
  });

  it("reports a session that stays locked, and removes the files", async () => {
    const homes = new NativeStateHomeManager({} as never);
    let homePath = "";
    const scenario = await setup({
      turns: [crash],
      send: refuse("/ai_runtime_sessions", isRelease),
      workspaces: new ExecutionWorkspaceManager(root),
      stateHomes: {
        acquire: (params) =>
          homes.acquire(params).pipe(
            Effect.tap((home) => {
              homePath = home.path;
              return Effect.void;
            }),
          ),
      },
    });
    const { id: executionId } = await scenario.run();
    expect(console.error).toHaveBeenCalledWith(
      "Provider run clean-up failed",
      expect.objectContaining({ executionId, resource: "session lease" }),
    );
    expect(homePath).not.toBe("");
    expect(existsSync(homePath)).toBe(false);
    expect(await readdir(root)).toEqual([]);
  });

  it("removes the home of a credential whose run cannot start", async () => {
    const scenario = await setupSubscription({
      stateHomes: openHomes(async () =>
        Response.json(
          { message: "The saved state is broken" },
          { status: 500 },
        ),
      ),
    });
    await saveSessionState(scenario);
    await scenario.run();
    expect((await scenario.storedExecution()).status).toBe("failed");
    const entries = await readdir(root, { recursive: true });
    expect(entries.filter((entry) => entry.endsWith("home"))).toEqual([]);
  });

  it("reports files that stay on the disk", async () => {
    vi.stubEnv("TMPDIR", root);
    const scenario = await setup({
      turns: [
        (process) => {
          // Nothing in this folder can be removed any more.
          chmodSync(root, 0o500);
          process.end(1);
        },
      ],
      stateHomes: openHomes(fetch),
      workspaces: new ExecutionWorkspaceManager(root),
    });
    const { id: executionId } = await scenario.run();
    expect(await readdir(root)).toHaveLength(2);
    for (const resource of ["workspace", "native home"]) {
      expect(console.error).toHaveBeenCalledWith(
        "Provider run clean-up failed",
        { executionId, resource, errorType: "EACCES" },
      );
    }
    expect(await scenario.storedLeases()).toEqual([{ lease: null }]);
  });
});

describe("A failed provider run whose failure cannot be saved", () => {
  const isFailed = (body: Record<string, unknown>) => body.status === "failed";

  it("saves the status after the first try fails", async () => {
    const scenario = await setup({
      turns: [crash],
      send: refuse("/ai_runtime_executions", isFailed, 1),
    });
    await scenario.run();
    expect((await scenario.storedExecution()).status).toBe("failed");
    expect((await scenario.storedEvents()).at(-1)?.type).toBe("error");
  });

  it("sends the final error when the status is never saved", async () => {
    const scenario = await setup({
      turns: [crash],
      send: refuse("/ai_runtime_executions", isFailed),
    });
    await scenario.run();
    expect(scenario.live.at(-1)?.type).toBe("error");
    expect((await scenario.storedEvents()).at(-1)?.type).toBe("error");
  });

  it("asks for a new sign-in when the event is not saved", async () => {
    const scenario = await setupSubscription({
      send: refuse("append_ai_runtime_event", (body) =>
        JSON.stringify(body).includes("waiting_for_authentication"),
      ),
      turns: [
        (process) => {
          process.line("stderr", "401 token_expired: please sign in again");
          process.end(1);
        },
      ],
    });
    await scenario.run();
    expect((await scenario.storedExecution()).status).toBe(
      "waiting_for_authentication",
    );
    const [connection] = await database.query<{ status: string }>(
      "select status from public.ai_runtime_connections where user_id = $1",
      [scenario.userId],
    );
    expect(connection.status).toBe("reauthentication_required");
  });
});

describe("A run that restores an earlier state", () => {
  /** A stored session whose state is in an object storage that never answers. */
  async function restoreFromSilentStorage() {
    const requests: AbortSignal[] = [];
    const scenario = await setup({
      stateHomes: openHomes(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            const signal = init?.signal ?? new AbortController().signal;
            requests.push(signal);
            signal.addEventListener("abort", () => reject(signal.reason));
          }),
      ),
    });
    await saveSessionState(scenario);
    await scenario.create();
    await expect.poll(() => requests.length).toBe(1);
    return { ...scenario, requests };
  }

  it("ends the download when the user stops the run", async () => {
    const scenario = await restoreFromSilentStorage();
    await runRuntimeEffect(
      scenario.coordinator.cancel(
        scenario.userId,
        scenario.request.executionId,
      ),
    );
    await scenario.settle();
    expect(scenario.requests[0].aborted).toBe(true);
    expect(await scenario.storedExecution()).toMatchObject({
      status: "cancelled",
      error: { code: "cancelled" },
    });
    expect(scenario.processes).toEqual([]);
  });
});

describe("Stop from another replica", () => {
  it("ends the run where it works", async () => {
    const owner = await setup({});
    const other = setupCoordinator({
      request: owner.request,
      realStorage: owner.storage,
    });
    const { executionId, userId } = owner.request;
    await owner.create();
    await expect.poll(() => owner.processes.length).toBe(1);
    const [process] = owner.processes;

    await runRuntimeEffect(other.coordinator.cancel(userId, executionId));
    await expect
      .poll(() => process.written, { timeout: 5_000 })
      .toEqual([{ cancel: true }]);
    process.end(1);
    await owner.settle();
    expect((await owner.storedExecution()).status).toBe("cancelled");
    expect((await owner.storedEvents()).at(-1)?.type).toBe("error");
  });

  /** Another replica saved a Stop, and the run cannot read it yet. */
  async function setupUnreadStop() {
    let stopRead = Promise.resolve();
    const owner = await setup({
      send: async (request) => {
        if (request.method === "GET" && request.url.includes("eq.cancelled"))
          await stopRead;
        return database.answer(request);
      },
    });
    const other = setupCoordinator({
      request: owner.request,
      realStorage: owner.storage,
    });
    await owner.create();
    await expect.poll(() => owner.processes.length).toBe(1);
    const { promise, resolve: allowStopRead } = Promise.withResolvers<void>();
    stopRead = promise;
    await runRuntimeEffect(
      other.coordinator.cancel(owner.userId, owner.request.executionId),
    );
    return { ...owner, process: owner.processes[0], allowStopRead };
  }

  it("stays saved when the run asks for an approval before it reads the Stop", async () => {
    const run = await setupUnreadStop();
    run.process.events({
      type: "approval_requested",
      approval: {
        id: randomUUID(),
        title: "Save a note",
        action: { type: "save_note" },
      },
    });
    await expect.poll(() => run.log).toContain("storage.createApproval");
    expect((await run.storedExecution()).status).toBe("cancelled");

    run.allowStopRead();
    await run.settle();
    expect(run.process.written).toEqual([{ cancel: true }]);
    expect(await run.storedExecution()).toMatchObject({
      status: "cancelled",
      error: { code: "cancelled" },
    });
  });

  it("is the reported end when the provider ends before the run reads the Stop", async () => {
    const run = await setupUnreadStop();
    run.process.write = () => {
      throw new Error("Runtime stdin is closed");
    };
    run.process.end(1);
    run.allowStopRead();
    await run.settle();
    expect(await run.storedExecution()).toMatchObject({
      status: "cancelled",
      error: { code: "cancelled" },
    });
    expect((await run.storedEvents()).at(-1)?.type).toBe("error");
  });

  it("ends a run whose replica is gone", async () => {
    const { request, storage, userId, storedExecution } =
      await createStoredRequest(database);
    const connection = await runRuntimeEffect(
      storage.getConnection(userId, request.connectionId),
    );
    const session = await runRuntimeEffect(
      storage.createSession({
        userId,
        connection,
        request,
      }),
    );
    await runRuntimeEffect(
      storage.createExecution({ request, connection, session }),
    );
    const { coordinator } = setupCoordinator({ request, realStorage: storage });
    await runRuntimeEffect(coordinator.cancel(userId, request.executionId));
    expect(await storedExecution()).toMatchObject({
      status: "cancelled",
      error: { code: "cancelled" },
    });
  });
});
