/**
 * Isolated detached process supervision tests for local stack idle
 * auto-shutdown and full teardown: ignores internal background chatter,
 * resets on real traffic, and cleanly stops all services, child processes,
 * watchdogs, and the idle monitor itself.
 */
import { existsSync } from "node:fs";
import {
  appendFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import {
  idleActivityFilePath,
  recordStackActivityEffect,
} from "../../../../launcher/idle-activity.mjs";
import {
  idleMonitorPidFilePath,
  readIdleMonitorStateEffect,
} from "../../../../launcher/idle-shutdown.mjs";

const recordStackActivity = (
  activityFile: string,
  options?: { nowMs?: number; source?: string },
) => Effect.runPromise(recordStackActivityEffect(activityFile, options));
const readIdleMonitorState = (config: { pidsDir: string }) =>
  Effect.runPromise(readIdleMonitorStateEffect(config));

const REPO_ROOT = path.resolve(__dirname, "../../../../..");

async function loadServiceAccessModule() {
  const modPath = path.join(REPO_ROOT, "server/launcher/service-access.mjs");
  return (await import(/* @vite-ignore */ modPath)) as {
    serviceAccess: (
      env: Record<string, string>,
      databaseUrl: string,
      options?: { combined?: boolean },
    ) => { core: Record<string, string> };
    signProjectJwt: (secret: string, role: string) => string;
  };
}

async function loadSupervisorModule() {
  const supPath = path.join(REPO_ROOT, "server/launcher/supervisor.mjs");
  const commonPath = path.join(
    REPO_ROOT,
    "server/launcher/supervisor-common.mjs",
  );
  const sup = (await import(/* @vite-ignore */ supPath)) as {
    readServiceState: (
      config: Record<string, unknown>,
      serviceName: string,
    ) => Effect.Effect<{ pid: number; supervisorPid?: number } | null, unknown>;
    startServices: (options: {
      config: Record<string, unknown>;
      registry: Map<string, Record<string, unknown>>;
      targets: string[];
      foreground?: boolean;
      noDeps?: boolean;
      log?: (line: string) => void;
    }) => Effect.Effect<unknown[], unknown>;
    stopServices: (options: {
      config: Record<string, unknown>;
      registry: Map<string, Record<string, unknown>>;
      targets: string[];
      log?: (line: string) => void;
    }) => Effect.Effect<void, unknown>;
  };
  const common = (await import(/* @vite-ignore */ commonPath)) as {
    isPidAlive: (pid: number) => boolean;
  };
  return {
    isPidAlive: common.isPidAlive,
    readServiceState: (config: Record<string, unknown>, serviceName: string) =>
      Effect.runPromise(sup.readServiceState(config, serviceName)),
    startServices: (options: {
      config: Record<string, unknown>;
      registry: Map<string, Record<string, unknown>>;
      targets: string[];
      foreground?: boolean;
      noDeps?: boolean;
      log?: (line: string) => void;
    }) => Effect.runPromise(sup.startServices(options)),
    stopServices: (options: {
      config: Record<string, unknown>;
      registry: Map<string, Record<string, unknown>>;
      targets: string[];
      log?: (line: string) => void;
    }) => Effect.runPromise(sup.stopServices(options)),
  };
}

async function waitForCondition(
  predicate: () => Promise<boolean> | boolean,
  timeoutMs: number,
  intervalMs = 50,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await delay(intervalMs);
  }
  return false;
}

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
});

describe("local detached stack idle auto-shutdown and full teardown", () => {
  async function createMockStackConfig(
    homeDir: string,
    env: Record<string, string>,
  ) {
    const stateDir = path.join(homeDir, "state");
    const logsDir = path.join(stateDir, "logs");
    const pidsDir = path.join(stateDir, "pids");
    await mkdir(logsDir, { recursive: true });
    await mkdir(pidsDir, { recursive: true });
    return {
      mode: "local",
      repoRoot: REPO_ROOT,
      homeDir,
      stateDir,
      logsDir,
      pidsDir,
      env,
      ports: {},
    };
  }

  async function createMockRegistry(dir: string) {
    const { serviceAccess, signProjectJwt } = await loadServiceAccessModule();
    const jwtSecret = "a".repeat(64);
    const access = serviceAccess(
      {
        JWT_SECRET: jwtSecret,
        SERVICE_ROLE_KEY: signProjectJwt(jwtSecret, "service_role"),
      },
      "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
      { combined: true },
    );

    const childPidFile = path.join(dir, "standalone-grandchild.pid");
    const standaloneScript = `
      const { spawn } = require("node:child_process");
      const fs = require("node:fs");
      const sub = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
      fs.writeFileSync(${JSON.stringify(childPidFile)}, String(sub.pid));
      const exitNow = () => { try { sub.kill("SIGTERM"); } catch {} process.exit(0); };
      process.on("SIGINT", exitNow);
      process.on("SIGTERM", exitNow);
      setInterval(() => {}, 1000);
    `;
    const watchedScript = `
      process.on("SIGTERM", () => process.exit(0));
      setInterval(() => {}, 1000);
    `;

    const registry = new Map<string, Record<string, unknown>>([
      [
        "postgres",
        {
          name: "postgres",
          dependsOn: [],
          stopSignal: "SIGINT",
          command: process.execPath,
          args: ["-e", standaloneScript],
          env: {},
          ready: () => Effect.sync(() => existsSync(childPidFile)),
          readyTimeoutMs: 10_000,
        },
      ],
      [
        "core",
        {
          name: "core",
          dependsOn: ["postgres"],
          restartOnExit: true,
          restartDelayMs: 250,
          stopSignal: "SIGTERM",
          command: process.execPath,
          args: ["-e", watchedScript],
          env: { ...access.core },
          ready: () => Effect.succeed(true),
          readyTimeoutMs: 10_000,
        },
      ],
    ]);

    return { registry, childPidFile };
  }

  it("tears down all services, child processes, watchdogs, and monitor after inactivity despite chatter", async () => {
    const dir = await makeTempDir("memex-idle-e2e-");
    const config = await createMockStackConfig(dir, {
      MEMEX_LOCAL_IDLE_SHUTDOWN_MS: "700",
    });
    const { registry, childPidFile } = await createMockRegistry(dir);
    const { isPidAlive, readServiceState, startServices, stopServices } =
      await loadSupervisorModule();

    try {
      await startServices({
        config,
        registry,
        targets: ["all"],
        foreground: false,
        log: () => {},
      });

      const pgState = await readServiceState(config, "postgres");
      const coreState = await readServiceState(config, "core");
      const monitorState = await readIdleMonitorState(config);
      const grandchildPid = Number(
        (await readFile(childPidFile, "utf8")).trim(),
      );

      expect(pgState?.pid).toBeGreaterThan(0);
      expect(coreState?.pid).toBeGreaterThan(0);
      expect(coreState?.supervisorPid).toBeGreaterThan(0);
      expect(monitorState?.pid).toBeGreaterThan(0);
      expect(isPidAlive(grandchildPid)).toBe(true);

      const gatewayLogPath = path.join(config.logsDir, "gateway.log");
      await delay(250);
      await appendFile(
        gatewayLogPath,
        [
          JSON.stringify({
            logger: "http.log.access.log0",
            msg: "handled request",
            request: { method: "GET", uri: "/" },
            status: 403,
          }),
          JSON.stringify({
            logger: "http.log.access.log0",
            msg: "handled request",
            memex_internal_caller: "workers",
            request: {
              method: "POST",
              uri: "/api/v1/rest/rpc/claim_qdrant_search_sync",
            },
            status: 200,
          }),
        ].join("\n") + "\n",
      );

      const allStopped = await waitForCondition(
        () =>
          !isPidAlive(pgState!.pid) &&
          !isPidAlive(grandchildPid) &&
          !isPidAlive(coreState!.pid) &&
          !isPidAlive(coreState!.supervisorPid!) &&
          !isPidAlive(monitorState!.pid),
        10_000,
      );
      expect(allStopped).toBe(true);
      expect(await readdir(config.pidsDir)).toEqual([]);
      expect(existsSync(idleActivityFilePath(config))).toBe(false);
    } finally {
      await stopServices({
        config,
        registry,
        targets: ["all"],
        log: () => {},
      }).catch(() => {});
    }
  }, 20_000);

  it("resets the idle timer on real activity and shuts down cleanly once activity stops", async () => {
    const dir = await makeTempDir("memex-idle-reset-");
    const config = await createMockStackConfig(dir, {
      MEMEX_LOCAL_IDLE_SHUTDOWN_MS: "800",
    });
    const { registry } = await createMockRegistry(dir);
    const { isPidAlive, readServiceState, startServices, stopServices } =
      await loadSupervisorModule();

    try {
      await startServices({
        config,
        registry,
        targets: ["all"],
        foreground: false,
        log: () => {},
      });

      const pgState = await readServiceState(config, "postgres");
      const coreState = await readServiceState(config, "core");
      const monitorState = await readIdleMonitorState(config);
      expect(pgState && coreState && monitorState).toBeTruthy();

      const gatewayLogPath = path.join(config.logsDir, "gateway.log");
      await delay(400);
      await recordStackActivity(idleActivityFilePath(config), {
        source: "core-request",
      });
      await delay(500);
      await appendFile(
        gatewayLogPath,
        `${JSON.stringify({
          logger: "http.log.access.log0",
          msg: "handled request",
          request: { method: "GET", uri: "/api/v1/rest/user_content_entities" },
          status: 200,
        })}\n`,
      );
      await delay(300);

      expect(isPidAlive(pgState!.pid)).toBe(true);
      expect(isPidAlive(coreState!.pid)).toBe(true);
      expect(isPidAlive(monitorState!.pid)).toBe(true);

      const allStopped = await waitForCondition(
        () =>
          !isPidAlive(pgState!.pid) &&
          !isPidAlive(coreState!.pid) &&
          !isPidAlive(coreState!.supervisorPid!) &&
          !isPidAlive(monitorState!.pid),
        10_000,
      );
      expect(allStopped).toBe(true);
    } finally {
      await stopServices({
        config,
        registry,
        targets: ["all"],
        log: () => {},
      }).catch(() => {});
    }
  }, 20_000);

  it("respects MEMEX_LOCAL_IDLE_SHUTDOWN_MINUTES=0 and stops idle-monitor on explicit stopServices", async () => {
    const dir = await makeTempDir("memex-idle-disabled-");
    const config = await createMockStackConfig(dir, {
      MEMEX_LOCAL_IDLE_SHUTDOWN_MINUTES: "0",
    });
    const { registry } = await createMockRegistry(dir);
    const { isPidAlive, readServiceState, startServices, stopServices } =
      await loadSupervisorModule();

    try {
      await startServices({
        config,
        registry,
        targets: ["all"],
        foreground: false,
        log: () => {},
      });

      const pgState = await readServiceState(config, "postgres");
      const coreState = await readServiceState(config, "core");
      expect(pgState?.pid).toBeGreaterThan(0);
      expect(coreState?.pid).toBeGreaterThan(0);
      expect(await readIdleMonitorState(config)).toBeNull();
      expect(existsSync(idleMonitorPidFilePath(config))).toBe(false);

      await stopServices({
        config,
        registry,
        targets: ["all"],
        log: () => {},
      });
      expect(isPidAlive(pgState!.pid)).toBe(false);
      expect(isPidAlive(coreState!.pid)).toBe(false);
      expect(isPidAlive(coreState!.supervisorPid!)).toBe(false);

      const armedConfig = await createMockStackConfig(dir, {
        MEMEX_LOCAL_IDLE_SHUTDOWN_MINUTES: "20",
      });
      await startServices({
        config: armedConfig,
        registry,
        targets: ["all"],
        foreground: false,
        log: () => {},
      });
      const armedMonitor = await readIdleMonitorState(armedConfig);
      expect(armedMonitor?.pid).toBeGreaterThan(0);
      expect(isPidAlive(armedMonitor!.pid)).toBe(true);

      await stopServices({
        config: armedConfig,
        registry,
        targets: ["all"],
        log: () => {},
      });
      expect(isPidAlive(armedMonitor!.pid)).toBe(false);
      expect(await readdir(armedConfig.pidsDir)).toEqual([]);
    } finally {
      await stopServices({
        config,
        registry,
        targets: ["all"],
        log: () => {},
      }).catch(() => {});
    }
  }, 20_000);
});
