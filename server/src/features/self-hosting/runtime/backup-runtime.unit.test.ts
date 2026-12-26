import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Effect } from "effect";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { captureBackendSentryException } from "../../core/errors/process-error-handler";
import { InstanceSetupStorage } from "../storage/instance-setup-storage";
import { hasRunningBackup } from "./backup-activity";
import { createBackupRuntime } from "./backup-runtime";
import type { SelfHostedServerConfig } from "./config";

vi.mock("../../core/errors/process-error-handler", () => ({
  captureBackendSentryException: vi.fn(async () => true),
}));

afterEach(() => {
  vi.mocked(captureBackendSentryException).mockClear();
});

/** An installation with a due backup and the given backup runner program. */
async function startDueBackup({
  runner,
  databaseUrl = "postgres://127.0.0.1:1/memex",
}: {
  runner: string;
  databaseUrl?: string;
}): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "memex-backup-runtime-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const operations = path.join(root, "client/touchpoints/self-hosting/ops");
  await mkdir(operations, { recursive: true });
  await writeFile(path.join(operations, "runner.mjs"), runner);
  const storage = new InstanceSetupStorage({
    stateRoot: root,
    envPath: undefined,
    database: {} as never,
  });
  await Effect.runPromise(
    storage.saveBackupSettings({
      mode: "folder",
      folder: path.join(root, "copies"),
    }),
  );
  const config = {
    stateRoot: root,
    discovery: { instanceId: "instance-1" },
  } as SelfHostedServerConfig;

  createBackupRuntime(config, storage, {
    PATH: process.env.PATH,
    MEMEX_RUNTIME_MODE: "self-hosted",
    MEMEX_ENV_FILE: path.join(root, "memex.env"),
    MEMEX_LAUNCHER_HOME: root,
    MEMEX_REPO_ROOT: root,
    MEMEX_DATABASE_URL: databaseUrl,
  }).runDue();
  expect(hasRunningBackup()).toBe(true);
  await vi.waitFor(() => expect(hasRunningBackup()).toBe(false), 10_000);
  return root;
}

it("runs a due backup with the settings of the installation", async () => {
  const root = await startDueBackup({
    runner: `
      import { writeFileSync } from "node:fs";
      const { MEMEX_STATE_ROOT, POSTGRES_HOST, POSTGRES_PORT } = process.env;
      writeFileSync(
        MEMEX_STATE_ROOT + "/run.json",
        JSON.stringify([process.argv[2], POSTGRES_HOST, POSTGRES_PORT]),
      );
    `,
  });

  expect(
    JSON.parse(await readFile(path.join(root, "run.json"), "utf8")),
  ).toEqual(["process-backup-requests", "127.0.0.1", "1"]);
  expect(captureBackendSentryException).not.toHaveBeenCalled();
});

it.each([
  {
    title: "the runner fails",
    runner: `console.error("Error: The folder is full"); process.exit(1);`,
    message: "The folder is full",
  },
  {
    title: "the database address is not valid",
    runner: "",
    databaseUrl: "not an address",
    message: "Invalid URL",
  },
])(
  "reports a due backup one time when $title",
  async ({ message, ...input }) => {
    await startDueBackup(input);

    expect(captureBackendSentryException).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message }),
      { context: "self-hosting:backup-run" },
    );
  },
);
