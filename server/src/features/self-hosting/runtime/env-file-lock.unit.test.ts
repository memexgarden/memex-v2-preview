import {
  chmod,
  lstat,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Effect, Fiber } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { updateEnvFile } from "../storage/instance-setup-storage";
import { createEnvFile, serveRelease } from "./test-env-file-processes";

const TEST_TIMEOUT_MS = 30_000;
const isRoot = process.getuid?.() === 0;

const leaveLock = async (envPath: string, ageMs: number, mode = 0o600) => {
  const lock = `${envPath}.lock`;
  await writeFile(lock, "{}", { mode });
  const updatedAt = new Date(Date.now() - ageMs);
  await utimes(lock, updatedAt, updatedAt);
  return lock;
};

it.each(["runner", "server"] as const)(
  "keeps both changes when the %s is between its read and its write",
  async (first) => {
    const app = await createEnvFile();
    const pause = await app.pauseAt("read");
    const changes = {
      runner: (env?: Record<string, string>) =>
        app.changeInRunner("rest.dbPool", 7, { env }),
      server: (env?: Record<string, string>) =>
        app.saveInServer("OPENROUTER_API_KEY", "new-key", { env }),
    };
    const paused = changes[first](pause.env);
    await pause.reached();
    const other = changes[first === "runner" ? "server" : "runner"]();
    // Without a lock, the other change ends in this time.
    await Promise.race([other, delay(1_500)]);
    await pause.goOn();
    await Promise.all([paused, other]);

    expect(await app.readValues()).toEqual({
      MEMEX_SERVER_VERSION: "1.0.0",
      OPENROUTER_API_KEY: "new-key",
      MEMEX_PERF_REST_DB_POOL: "7",
    });
    expect(await app.listFolder()).toEqual(["memex.env"]);
  },
  TEST_TIMEOUT_MS,
);

it(
  "keeps the changes of eight processes",
  async () => {
    const app = await createEnvFile();
    const names = Array.from({ length: 4 }, (_, index) => `SETTING_${index}`);
    await Promise.all([
      ...names.map((name) => app.saveInServer(name, "saved")),
      app.changeInRunner("rest.dbPool", 9),
      app.changeInRunner("postgres.workMemMb", 9),
      app.changeInRunner("postgres.maxConnections", 90),
      app.changeInRunner("rest.cpuCores", 2),
    ]);

    const saved = Object.keys(await app.readValues()).toSorted();
    expect(saved).toEqual(
      [
        "MEMEX_SERVER_VERSION",
        ...names,
        "MEMEX_PERF_REST_DB_POOL",
        "MEMEX_PERF_PG_WORK_MEM_MB",
        "MEMEX_PERF_PG_MAX_CONNECTIONS",
        "MEMEX_PERF_REST_CPU_CORES",
      ].toSorted(),
    );
  },
  TEST_TIMEOUT_MS,
);

// An update as root needs a separate service user.
it.skipIf(isRoot)(
  "keeps a setting that a person saves while an update downloads",
  async () => {
    const app = await createEnvFile();
    const download = await serveRelease(app.root);
    const update = app.update(download.release, { env: download.env });
    await Promise.race([download.requested, update]);
    await app.saveInServer("OPENROUTER_API_KEY", "new-key");
    download.send();
    await update;

    expect(await app.readValues()).toMatchObject({
      MEMEX_SERVER_VERSION: "2.0.0",
      OPENROUTER_API_KEY: "new-key",
    });
    expect(await app.listFolder()).toEqual(["memex.env"]);
  },
  TEST_TIMEOUT_MS,
);

it(
  "leaves no part of the update status when its write fails",
  async () => {
    const app = await createEnvFile();
    const update = app.update(
      // More than one block of the file system limit below.
      { version: "2".repeat(3_000), requiresBackup: false },
      { blocks: 1 },
    );
    await expect(update).rejects.toMatchObject({
      stderr: expect.stringContaining("EFBIG"),
    });
    const files = await readdir(app.root);
    expect(files.filter((name) => name.includes("last-update"))).toEqual([]);
  },
  TEST_TIMEOUT_MS,
);

it.each(["runner", "server"] as const)(
  "keeps the env file and leaves no other file when the write of the %s fails",
  async (writer) => {
    const app = await createEnvFile();
    // More than one block of the file system limit below.
    const long = `# ${"-".repeat(3_000)}\nMEMEX_SERVER_VERSION=1.0.0\n`;
    await writeFile(app.envPath, long);
    const change =
      writer === "runner"
        ? app.changeInRunner("rest.dbPool", 7, { blocks: 1 })
        : app.saveInServer("OPENROUTER_API_KEY", "new-key", { blocks: 1 });

    await expect(change).rejects.toMatchObject({
      stderr: expect.stringContaining("EFBIG"),
    });
    expect(await readFile(app.envPath, "utf8")).toBe(long);
    expect(await app.listFolder()).toEqual(["memex.env"]);
  },
  TEST_TIMEOUT_MS,
);

it.each(["runner", "server"] as const)(
  "hides the new text of the %s from other accounts before it has its name",
  async (writer) => {
    const app = await createEnvFile();
    const pause = await app.pauseAt("rename");
    const change =
      writer === "runner"
        ? app.changeInRunner("rest.dbPool", 7, { env: pause.env })
        : app.saveInServer("OPENROUTER_API_KEY", "key", { env: pause.env });
    await Promise.race([pause.reached(), change]);
    const temporary = (await app.listFolder()).find((name) =>
      name.endsWith(".tmp"),
    );
    if (!temporary) throw new Error("Expected a temporary file");
    const { mode } = await stat(path.join(app.folder, temporary));
    expect(mode & 0o777).toBe(0o600);
    await pause.goOn();
    await change;
    expect((await stat(app.envPath)).mode & 0o777).toBe(0o600);
  },
  TEST_TIMEOUT_MS,
);

it.each(["runner", "server"] as const)(
  "changes the file behind a link in the %s and keeps the link",
  async (writer) => {
    const app = await createEnvFile();
    const target = path.join(app.root, "real.env");
    await rename(app.envPath, target);
    await symlink(target, app.envPath);
    await (writer === "runner"
      ? app.changeInRunner("rest.dbPool", 7)
      : app.saveInServer("OPENROUTER_API_KEY", "new-key"));

    expect((await lstat(app.envPath)).isSymbolicLink()).toBe(true);
    expect(await readFile(target, "utf8")).toMatch(/new-key|DB_POOL=7/);
  },
  TEST_TIMEOUT_MS,
);

it(
  "goes on after a process was killed, also when root made the lock",
  async () => {
    const app = await createEnvFile();
    // The service user cannot open a lock file of root, but owns the folder.
    await leaveLock(app.envPath, 60_000, 0o000);
    await app.saveInServer("OPENROUTER_API_KEY", "new-key");
    await leaveLock(app.envPath, 60_000, 0o000);
    await app.changeInRunner("rest.dbPool", 7);

    expect(await app.readValues()).toMatchObject({
      OPENROUTER_API_KEY: "new-key",
      MEMEX_PERF_REST_DB_POOL: "7",
    });
    expect(await app.listFolder()).toEqual(["memex.env"]);
  },
  TEST_TIMEOUT_MS,
);

it.each(["runner", "server"] as const)(
  "changes nothing in the %s and says why when another process keeps the lock",
  async (writer) => {
    const app = await createEnvFile();
    const lock = await leaveLock(app.envPath, 0);
    const heartbeat = setInterval(() => {
      const now = new Date();
      void utimes(lock, now, now);
    }, 100);
    onTestFinished(() => clearInterval(heartbeat));
    const env = await app.fastClock();
    const change =
      writer === "runner"
        ? app.changeInRunner("rest.dbPool", 7, { env })
        : app.saveInServer("OPENROUTER_API_KEY", "secret-key", { env });

    const failure = await change.then(
      () => null,
      (error: { stderr: string }) => error,
    );
    expect(failure?.stderr).toContain(
      `the lock file ${lock} cannot be used: It was in use for 60 seconds`,
    );
    expect(failure?.stderr).not.toContain("secret-key");
    expect(await app.readValues()).toEqual({ MEMEX_SERVER_VERSION: "1.0.0" });
  },
  TEST_TIMEOUT_MS,
);

it.skipIf(isRoot)(
  "changes nothing and says why when the folder is read-only",
  async () => {
    const app = await createEnvFile();
    await chmod(app.folder, 0o555);
    onTestFinished(() => chmod(app.folder, 0o755));
    for (const change of [
      () => app.changeInRunner("rest.dbPool", 7),
      () => app.saveInServer("OPENROUTER_API_KEY", "new-key"),
    ]) {
      await expect(change()).rejects.toMatchObject({
        stderr: expect.stringMatching(
          /memex\.env\.lock cannot be used: EACCES/,
        ),
      });
    }
    expect(await app.readValues()).toEqual({ MEMEX_SERVER_VERSION: "1.0.0" });
  },
  TEST_TIMEOUT_MS,
);

it("stops a save that waits, and lets the next one through", async () => {
  const { envPath, readValues, listFolder } = await createEnvFile();
  const lock = await leaveLock(envPath, 0);
  const save = (value: string) =>
    updateEnvFile(envPath, () => ({ OPENROUTER_API_KEY: value }));
  const waiting = Effect.runFork(save("stopped"));
  await delay(200);
  await Effect.runPromise(Fiber.interrupt(waiting));

  await rm(lock);
  await Effect.runPromise(save("saved"));
  expect(await readValues()).toMatchObject({ OPENROUTER_API_KEY: "saved" });
  expect(await listFolder()).toEqual(["memex.env"]);
});

it("ends the turn of a save that stops at any moment", async () => {
  const { envPath, readValues, listFolder } = await createEnvFile();
  for (let step = 0; step < 40; step += 1) {
    const save = Effect.runFork(
      updateEnvFile(envPath, () => ({ [`STEP_${step}`]: "saved" })),
    );
    await delay(step / 10);
    await Effect.runPromise(Fiber.interrupt(save));
  }
  await Effect.runPromise(updateEnvFile(envPath, () => ({ LAST: "saved" })));
  expect(await readValues()).toMatchObject({ LAST: "saved" });
  expect(await listFolder()).toEqual(["memex.env"]);
});

it.each(["configure", "server"] as const)(
  "keeps both changes when %s is between its read and its write during configure",
  async (first) => {
    const app = await createEnvFile();
    await app.configure("https://initial.example.com");
    const pause = await app.pauseAt("read");
    const changes = {
      configure: (env?: Record<string, string>) =>
        app.configure("https://updated.example.com", { env }),
      server: (env?: Record<string, string>) =>
        app.saveInServer("OPENROUTER_API_KEY", "new-key", { env }),
    };
    const paused = changes[first](pause.env);
    await pause.reached();
    const other = changes[first === "configure" ? "server" : "configure"]();
    // Without a lock, the other change ends in this time.
    await Promise.race([other, delay(1_500)]);
    await pause.goOn();
    await Promise.all([paused, other]);

    expect(await app.readValues()).toMatchObject({
      MEMEX_PUBLIC_ORIGIN: "https://updated.example.com",
      OPENROUTER_API_KEY: "new-key",
    });
    expect(await app.listFolder()).toEqual(["memex.env"]);
  },
  TEST_TIMEOUT_MS,
);

it(
  "hides the new text of configure from other accounts before it has its name",
  async () => {
    const app = await createEnvFile();
    const pause = await app.pauseAt("rename");
    const change = app.configure("https://updated.example.com", {
      env: pause.env,
    });
    await Promise.race([pause.reached(), change]);
    const temporary = (await app.listFolder()).find((name) =>
      name.endsWith(".tmp"),
    );
    if (!temporary) throw new Error("Expected a temporary file");
    const { mode } = await stat(path.join(app.folder, temporary));
    expect(mode & 0o777).toBe(0o600);
    await pause.goOn();
    await change;
    expect((await stat(app.envPath)).mode & 0o777).toBe(0o600);
    expect(await app.listFolder()).toEqual(["memex.env"]);
  },
  TEST_TIMEOUT_MS,
);

it(
  "keeps the env file and leaves no other file when configure write fails",
  async () => {
    const app = await createEnvFile();
    await app.configure("https://initial.example.com");
    const original = await readFile(app.envPath, "utf8");

    await expect(
      app.configure("https://updated.example.com", { blocks: 1 }),
    ).rejects.toMatchObject({
      stderr: expect.stringContaining("EFBIG"),
    });
    expect(await readFile(app.envPath, "utf8")).toBe(original);
    expect(await app.listFolder()).toEqual(["memex.env"]);
  },
  TEST_TIMEOUT_MS,
);

it(
  "changes the file behind a link in configure and keeps the link",
  async () => {
    const app = await createEnvFile();
    const target = path.join(app.root, "real.env");
    await rename(app.envPath, target);
    await symlink(target, app.envPath);
    await app.configure("https://updated.example.com");

    expect((await lstat(app.envPath)).isSymbolicLink()).toBe(true);
    expect(await readFile(target, "utf8")).toContain(
      "MEMEX_PUBLIC_ORIGIN=https://updated.example.com",
    );
  },
  TEST_TIMEOUT_MS,
);

it(
  "changes nothing in configure and says why when another process keeps the lock",
  async () => {
    const app = await createEnvFile();
    const lock = await leaveLock(app.envPath, 0);
    const heartbeat = setInterval(() => {
      const now = new Date();
      void utimes(lock, now, now);
    }, 100);
    onTestFinished(() => clearInterval(heartbeat));
    const env = await app.fastClock();

    const failure = await app
      .configure("https://updated.example.com", { env })
      .then(
        () => null,
        (error: { stderr: string }) => error,
      );
    expect(failure?.stderr).toContain(
      `the lock file ${lock} cannot be used: It was in use for 60 seconds`,
    );
    expect(await app.readValues()).toEqual({ MEMEX_SERVER_VERSION: "1.0.0" });
  },
  TEST_TIMEOUT_MS,
);
