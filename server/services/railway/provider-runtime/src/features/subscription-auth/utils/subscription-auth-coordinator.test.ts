import { existsSync } from "node:fs";
import { chmod, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setImmediate as nextTurn } from "node:timers/promises";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { RuntimeEncryption } from "../../core/utils/encryption";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import {
  ScriptedProcessExecutor,
  type ProcessScript,
} from "../../provider-models/utils/test-scripted-process";
import { AiRuntimeStorage } from "../../provider-state/storage/ai-runtime-storage";
import { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";
import {
  SubscriptionAuthCoordinator,
  type SubscriptionAuthCeremony,
} from "./subscription-auth-coordinator";

// Each test uses a real database, which is slow on a loaded machine.
vi.setConfig({ testTimeout: 20_000 });

let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;

beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);
afterAll(() => database?.close());
afterEach(() => {
  vi.restoreAllMocks();
});

const prints = (exitCode: number, ...lines: string[]): ProcessScript => ({
  prints: {
    exitCode,
    lines: lines.map((line) => ({ channel: "stdout", line })),
  },
});

/** One login on a real database. Only the command of the provider is scripted. */
async function logIn(params: {
  script: ProcessScript;
  /** What the command does in its home before it prints. */
  inHome?: (home: string) => Promise<void>;
}) {
  const userId = await database.createUser();
  const processes = new ScriptedProcessExecutor(params.script);
  const start = processes.start.bind(processes);
  vi.spyOn(processes, "start").mockImplementation(async (spec) => {
    await params.inHome?.(spec.cwd);
    return start(spec);
  });
  const coordinator = new SubscriptionAuthCoordinator(
    processes,
    new AiRuntimeStorage({
      db: database.db,
      encryption: new RuntimeEncryption("subscription-auth-coordinator-test"),
    }),
    { grok: "grok-bin" } as never,
    { grok: {} } as never,
    () => undefined,
  );
  const { id } = await runRuntimeEffect(
    coordinator.start({ userId, provider: "grok", displayName: "Grok" }),
  );
  const seen: SubscriptionAuthCeremony[] = [];
  const ended = new Promise<SubscriptionAuthCeremony>((resolve) => {
    coordinator.subscribe(userId, id, (ceremony) => {
      seen.push(ceremony);
      if (!["pending", "waiting_for_user"].includes(ceremony.status))
        resolve(ceremony);
    });
  });
  /** The moment in which a shutdown no longer waits for the login. */
  const released = async () => {
    while (coordinator.hasActiveCeremonies()) await nextTurn();
  };
  return { ended, processes, released, seen };
}

it("stays active until the home of a saved login is removed", async () => {
  const { ended, processes, released } = await logIn({
    script: prints(0),
    inHome: async (home) => {
      await writeFile(join(home, "auth.json"), "{}");
      await Promise.all(
        Array.from({ length: 300 }, (_, index) =>
          writeFile(join(home, `cache-${index}`), ""),
        ),
      );
    },
  });

  expect(await ended).toMatchObject({
    status: "completed",
    connection: { provider: "grok", status: "connected" },
  });
  await released();

  expect(existsSync(processes.launches[0].cwd)).toBe(false);
});

it("reports a home that it cannot remove", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const { ended, processes, released } = await logIn({
    script: prints(0),
    inHome: async (home) => {
      const locked = join(home, "locked");
      await mkdir(locked);
      await writeFile(join(locked, "auth.json"), "{}");
      await chmod(locked, 0o500);
    },
  });
  const home = processes.launches[0]?.cwd;

  expect((await ended).status).toBe("completed");
  await released();

  expect(log.mock.calls).toEqual([
    [
      "Provider run clean-up failed",
      { provider: "grok", resource: "login home", errorType: "EACCES" },
    ],
  ]);
  const kept = home ?? processes.launches[0].cwd;
  await chmod(join(kept, "locked"), 0o700);
  await rm(kept, { recursive: true });
});

it("shows the address and the code, and reports the failure of the command", async () => {
  const { ended, released, seen } = await logIn({
    script: prints(
      3,
      "Open \u001b[1mhttps://accounts.x.ai/device\u001b[0m",
      "Code: ABCD-1234",
    ),
  });

  expect(await ended).toMatchObject({
    status: "failed",
    error: "Provider login exited with code 3",
  });
  expect(seen).toContainEqual(
    expect.objectContaining({
      status: "waiting_for_user",
      verificationUrl: "https://accounts.x.ai/device",
      userCode: "ABCD-1234",
    }),
  );
  await released();
});

it("reports a command that does not start", async () => {
  const { ended, released } = await logIn({
    script: prints(0),
    inHome: () => Promise.reject(new Error("spawn ENOENT")),
  });

  expect(await ended).toMatchObject({
    status: "failed",
    error: "spawn ENOENT",
  });
  await released();
});
