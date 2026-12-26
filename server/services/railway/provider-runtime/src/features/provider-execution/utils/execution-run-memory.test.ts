import { Effect, Exit, Scope } from "effect";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import {
  createRuntimeScope,
  runRuntimeEffect,
} from "../../core/utils/runtime-scope";
import { CodexAppServerAdapter } from "../../provider-adapters/adapters/codex-app-server-adapter";
import type { ProviderLaunchContext } from "../../provider-adapters/types";
import { CodexSessionStateStorage } from "../../provider-state/storage/codex-session-state-storage";
import { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";
import type { CodexProcess } from "./test-codex-process";
import { setupCoordinator } from "./test-execution-coordinator-scenario";
import { chatCapture, refuseWrites } from "./test-stored-execution";

// Each test uses a real database, which is slow on a loaded machine.
vi.setConfig({ testTimeout: 20_000, expect: { poll: { timeout: 10_000 } } });

let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;

beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);
afterAll(() => database?.close());

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

const answer = (process: CodexProcess) =>
  process.answer(chatCapture.validAnswer);

/** The names of the collections of the publisher that have an entry of the run. */
const collectionsWith = (publisher: object, executionId: string) =>
  Object.entries(publisher).flatMap(([name, value]) =>
    (value instanceof Map || value instanceof Set) && value.has(executionId)
      ? [name]
      : [],
  );

/** Codex, which accepts a steering message only when the test says so. */
class SlowSteeringAdapter extends CodexAppServerAdapter {
  readonly accepted = Promise.withResolvers<void>();

  constructor() {
    super("codex", new CodexSessionStateStorage());
  }

  override createSession(context: ProviderLaunchContext) {
    const session = super.createSession(context);
    const prepareSteer = session.prepareSteer.bind(session);
    session.prepareSteer = async (text) => {
      const steer = await prepareSteer(text);
      return steer && { ...steer, accepted: this.accepted.promise };
    };
    return session;
  }
}

describe("The memory of the runtime after a run", () => {
  it.each([
    ["completed", answer],
    ["failed", (process: CodexProcess) => process.end(1)],
  ])("has nothing of a %s run", async (status, turn) => {
    const scenario = await setupCoordinator(database, { turns: [turn] });
    const { id } = await scenario.run();
    expect((await scenario.storedExecution()).status).toBe(status);
    // The test itself still listens.
    await expect
      .poll(() => collectionsWith(scenario.events, id))
      .toEqual(["listeners"]);
  });

  it("keeps only the unsaved events of a run whose events were not saved", async () => {
    const scenario = await setupCoordinator(database, {
      turns: [answer],
      send: refuseWrites(database, { target: "append_ai_runtime_event" }),
    });
    const { id } = await scenario.run();
    // A reader that connects later still has to learn how the run ended.
    await expect
      .poll(() => collectionsWith(scenario.events, id))
      .toEqual(["listeners", "liveEvents"]);
  });

  it("continues the event numbers for a steering message that ends after the run", async () => {
    const adapter = new SlowSteeringAdapter();
    const scenario = await setupCoordinator(database, { adapter });
    const { userId, request, events } = scenario;
    const process = await scenario.start();
    const steering = runRuntimeEffect(
      scenario.coordinator.steer(userId, request.executionId, "Shorter"),
    );
    await expect.poll(() => process.steers).toEqual(["Shorter"]);
    answer(process);
    await scenario.settle();
    adapter.accepted.resolve();
    await steering;
    const stored = await scenario.storedEvents();
    expect(stored.at(-1)?.type).toBe("user_message");
    expect(scenario.live.at(-1)).toMatchObject({
      type: "user_message",
      sequence: stored.length,
    });
    await expect
      .poll(() => collectionsWith(events, request.executionId))
      .toEqual(["listeners"]);
  });

  it("does not hold a run or the runtime while the last event is saved", async () => {
    const save = Promise.withResolvers<void>();
    onTestFinished(() => save.resolve());
    const scope = createRuntimeScope();
    const scenario = await setupCoordinator(database, {
      processScope: scope,
      send: async (request) => {
        if (request.url.endsWith("/append_ai_runtime_event")) {
          await save.promise;
        }
        return database.answer(request);
      },
    });
    const { userId, request, events, storage } = scenario;
    const { executionId } = request;
    const connection = await runRuntimeEffect(
      storage.getConnection(userId, request.connectionId),
    );
    const session = await runRuntimeEffect(
      storage.createSession({ userId, connection, request }),
    );
    const execution = await runRuntimeEffect(
      storage.createExecution({ request, connection, session }),
    );
    await runRuntimeEffect(
      events.duringRun(
        executionId,
        Effect.sync(() => {
          events.appendLive({
            execution,
            payload: { type: "status", status: "running" },
          });
        }),
      ),
    );
    await runRuntimeEffect(Scope.close(scope, Exit.void));
    expect(collectionsWith(events, executionId)).toContain("persistenceTails");
  });
});
