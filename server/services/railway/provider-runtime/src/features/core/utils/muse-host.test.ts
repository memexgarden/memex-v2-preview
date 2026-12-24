import { getEventListeners } from "node:events";
import { Effect } from "effect";
import { afterEach, expect, it, vi } from "vitest";
import { listMuseModels } from "../../provider-models/utils/muse-model-discovery";
import { ScriptedProcessExecutor } from "../../provider-models/utils/test-scripted-process";
import { NativeSubscriptionValidationService } from "../../subscription-auth/services/native-subscription-validation-service";
import { MuseHost } from "./muse-host";
import { runRuntimeEffect } from "./runtime-scope";

type ProcessScript = ConstructorParameters<typeof ScriptedProcessExecutor>[0];

/** A session host that rejects `method`, or never answers it. */
function setup(answer: ProcessScript["answer"]) {
  const processes = new ScriptedProcessExecutor({ answer });
  const start = processes.start.bind(processes);
  vi.spyOn(processes, "start").mockImplementation(async (spec) => {
    const handle = await start(spec);
    spec.signal?.addEventListener("abort", () => handle.cancel(), {
      once: true,
    });
    return {
      ...handle,
      // What the process executor reports when a write to a dead process fails.
      wait: async () => {
        await handle.wait();
        throw new Error("write EPIPE");
      },
    };
  });
  return processes;
}

const accept = (id: unknown) => [{ id, result: {} }];
const ignoreFrom =
  (method: string): ProcessScript["answer"] =>
  (message) =>
    message.id && message.method !== method ? accept(message.id) : [];

const discover = (processes: ScriptedProcessExecutor) =>
  listMuseModels({
    processes,
    command: "muse-bin",
    connection: { provider: "muse", authMode: "subscription" } as Parameters<
      typeof listMuseModels
    >[0]["connection"],
    credential: "bundle",
    nativeHome: "/native/home",
  });

afterEach(() => {
  vi.useRealTimers();
});

it("reports why a request failed, not how the process ended", async () => {
  const processes = setup((message) =>
    message.method === "model/list"
      ? [{ id: message.id, error: { code: -32601 } }]
      : message.id
        ? accept(message.id)
        : [],
  );
  await expect(runRuntimeEffect(discover(processes))).rejects.toThrow(
    "This Muse Code runtime does not support the requested session API",
  );
  expect(processes.running).toBe(0);
});

it("stops the process and its timers when a request gets no answer", async () => {
  vi.useFakeTimers();
  const processes = setup(ignoreFrom("model/list"));
  const failure = expect(runRuntimeEffect(discover(processes))).rejects.toThrow(
    "Muse model/list timed out",
  );
  await vi.waitFor(() =>
    expect(processes.received.at(-1)?.method).toBe("model/list"),
  );
  await vi.advanceTimersByTimeAsync(20_000);
  await failure;
  expect(processes.running).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it("fails a request at once when the process ends", async () => {
  const processes = setup(ignoreFrom("account/read"));
  const reading = runRuntimeEffect(
    Effect.scoped(
      Effect.gen(function* () {
        let stop = () => undefined as void;
        const host = yield* MuseHost.open({
          processes,
          command: "muse-bin",
          nativeHome: "/native/home",
          onProcess: (handle) => (stop = () => handle.cancel()),
        });
        setTimeout(stop, 10);
        return yield* host.request("account/read");
      }),
    ),
  );
  await expect(reading).rejects.toThrow("Muse Code session host stopped");
});

it("releases an aborted validation while the turn runs", async () => {
  const processes = setup((message) => {
    if (!message.id) return [];
    if (message.method === "account/read") {
      return [{ id: message.id, result: { state: "accountLogin" } }];
    }
    return message.method === "session/start"
      ? [{ id: message.id, result: { session: { sessionId: "session-1" } } }]
      : accept(message.id);
  });
  const service = new NativeSubscriptionValidationService({
    processes,
    commands: { codex: "codex-bin", claude: "claude-bin", muse: "muse-bin" },
  });
  const controller = new AbortController();
  const validated = expect(
    service.validate({
      provider: "muse",
      nativeHome: "/native/home",
      signal: controller.signal,
    } as Parameters<typeof service.validate>[0]),
  ).rejects.toThrow("The client disconnected");
  await vi.waitFor(() =>
    expect(processes.received.at(-1)?.method).toBe("turn/start"),
  );
  controller.abort(new Error("The client disconnected"));
  await validated;
  expect(processes.running).toBe(0);
  expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
});

it("completes a device login when the notification comes before the response", async () => {
  const processes = setup((message) => {
    if (message.method === "account/loginStart") {
      return [
        { method: "account/loginCompleted", params: { outcome: "granted" } },
        {
          id: message.id,
          result: {
            verificationUrl: "https://example.test/device",
            userCode: "CODE",
          },
        },
      ];
    }
    if (message.method === "account/read") {
      return [{ id: message.id, result: { state: "accountLogin" } }];
    }
    return message.id ? accept(message.id) : [];
  });
  const onVerification = vi.fn();
  await runRuntimeEffect(
    Effect.scoped(
      Effect.gen(function* () {
        const host = yield* MuseHost.open({
          processes,
          command: "muse-bin",
          nativeHome: "/native/home",
        });
        yield* host.loginDevice(onVerification);
      }),
    ),
  );
  expect(onVerification).toHaveBeenCalledOnce();
  expect(processes.running).toBe(0);
});
