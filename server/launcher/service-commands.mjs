import { Effect } from "effect";
import process from "node:process";
import { loadLauncherConfigEffect } from "./config.mjs";
import {
  prepareServiceExecPlan,
  stripExecInternalArgs,
  writeAllSync,
} from "./exec.mjs";
import { runFunctionsWatch } from "./functions-watch.mjs";
import {
  applyRuntimeModeOverrides,
  buildLegacyServerService,
} from "./service-overrides.mjs";
import {
  LEGACY_MERGED_SERVICES,
  buildLegacySingleService,
  buildServiceRegistry,
} from "./services.mjs";
import {
  DEFAULT_SYSTEMD_ENV_FILE,
  DEFAULT_SYSTEMD_UNIT_DIR,
  installSystemdUnits,
  renderSystemdUnits,
  writeSystemdUnits,
} from "./systemd.mjs";
import {
  getServicesStatus,
  startServices,
  stopServices,
  tailServiceLogs,
  waitForReady,
} from "./supervisor.mjs";
import { VALUE_FLAGS } from "./cli-options.mjs";

const SERVICE_ALIASES = {
  provider: "provider-runtime",
  auth: "core",
  storage: "core",
  "storage-gateway": "core",
  functions: "core",
  "functions-always-on": "core",
  "functions-serverless": "core",
  functionsAlwaysOn: "core",
  functionsServerless: "core",
  server: "core",
  db: "postgres",
};

function normalizeServiceTarget(target) {
  return SERVICE_ALIASES[target] ?? target;
}

function normalizeUniqueTargets(targets) {
  return [...new Set(targets.map(normalizeServiceTarget))];
}

export const runServiceCommand = Effect.fnUntraced(function* ({
  command,
  targets,
  flags,
  config,
  cliPath,
}) {
  const registry = yield* applyRuntimeModeOverrides(
    yield* buildServiceRegistry(config),
    config,
  );

  if (command === "systemd") {
    const [subcommand, ...serviceTargets] = targets;
    const systemdConfig =
      config.mode === "self-hosted"
        ? config
        : yield* loadLauncherConfigEffect({
            mode: "self-hosted",
            homeDir: typeof flags.home === "string" ? flags.home : undefined,
            cacheDir:
              typeof flags["cache-dir"] === "string"
                ? flags["cache-dir"]
                : undefined,
            dataDir:
              typeof flags["data-dir"] === "string"
                ? flags["data-dir"]
                : undefined,
            stateDir:
              typeof flags["state-dir"] === "string"
                ? flags["state-dir"]
                : undefined,
            envFile:
              typeof flags["env-file"] === "string"
                ? flags["env-file"]
                : undefined,
            portOffset:
              typeof flags["port-offset"] === "string"
                ? Number(flags["port-offset"])
                : undefined,
          });
    const systemdRegistry =
      config.mode === "self-hosted"
        ? registry
        : yield* applyRuntimeModeOverrides(
            yield* buildServiceRegistry(systemdConfig),
            systemdConfig,
          );

    const sharedOptions = {
      config: systemdConfig,
      registry: systemdRegistry,
      services:
        serviceTargets.length > 0
          ? normalizeUniqueTargets(serviceTargets)
          : null,
      envFile:
        typeof flags["env-file"] === "string"
          ? flags["env-file"]
          : DEFAULT_SYSTEMD_ENV_FILE,
      user: typeof flags.user === "string" ? flags.user : "memex",
      group:
        typeof flags.group === "string"
          ? flags.group
          : typeof flags.user === "string"
            ? flags.user
            : "memex",
      nodeBin:
        typeof flags["node-bin"] === "string"
          ? flags["node-bin"]
          : systemdConfig.nodeBin,
      repoRoot:
        typeof flags["repo-root"] === "string"
          ? flags["repo-root"]
          : systemdConfig.repoRoot,
    };

    if (subcommand === "render") {
      const units = renderSystemdUnits(sharedOptions);
      if (typeof flags["output-dir"] === "string") {
        yield* writeSystemdUnits({
          units,
          outputDir: flags["output-dir"],
        });
        return;
      }
      for (const [filename, content] of units.entries()) {
        process.stdout.write(`# === ${filename} ===\n${content}\n`);
      }
      return;
    }

    if (subcommand === "install") {
      yield* installSystemdUnits({
        ...sharedOptions,
        unitDir:
          typeof flags["unit-dir"] === "string"
            ? flags["unit-dir"]
            : DEFAULT_SYSTEMD_UNIT_DIR,
        enable: flags["no-enable"] !== true,
        start: flags.start === true,
      });
      return;
    }

    return yield* Effect.fail(
      new Error(
        "Usage: systemd <render|install> [services...] [--output-dir <dir>] [--unit-dir <dir>] [--env-file <path>] [--user <user>]",
      ),
    );
  }

  if (command === "wait-ready") {
    const [serviceName] = targets;
    const service = serviceName ? registry.get(serviceName) : null;
    if (!service) {
      return yield* Effect.fail(
        new Error(
          "Usage: wait-ready <service> [--mode self-hosted] [--env-file <path>]",
        ),
      );
    }
    yield* waitForReady(service, {
      timeoutMs: service.readyTimeoutMs ?? 120_000,
    });
    return;
  }

  const buildLegacyRailwayRegistry = Effect.fnUntraced(
    function* (legacyTargets) {
      const legacyRegistry = new Map();
      for (const target of legacyTargets) {
        const service =
          target === "server"
            ? buildLegacyServerService(config)
            : buildLegacySingleService(target, config);
        if (service) {
          legacyRegistry.set(service.name, service);
        }
      }
      return yield* applyRuntimeModeOverrides(legacyRegistry, config);
    },
  );

  if (command === "exec") {
    if (targets.length !== 1) {
      return yield* Effect.fail(
        new Error(
          "Usage: /bin/sh server/launcher/exec.sh <service> [--mode self-hosted|railway] [options]",
        ),
      );
    }
    const rawPlanFd = flags["exec-plan-fd"];
    if (
      typeof rawPlanFd !== "string" ||
      !/^\d+$/.test(rawPlanFd) ||
      Number(rawPlanFd) < 3
    ) {
      return yield* Effect.fail(
        new Error(
          'Direct "cli.mjs exec" cannot replace the Node process; run: /bin/sh server/launcher/exec.sh <service> [options]',
        ),
      );
    }
    const planFd = Number(rawPlanFd);
    const rawExecPid = flags["exec-pid"];
    if (
      rawExecPid !== undefined &&
      (typeof rawExecPid !== "string" ||
        !/^\d+$/.test(rawExecPid) ||
        Number(rawExecPid) <= 0)
    ) {
      return yield* Effect.fail(
        new Error(`Invalid --exec-pid value: ${String(rawExecPid)}`),
      );
    }
    const execPid = rawExecPid ? Number(rawExecPid) : process.pid;

    const [rawTarget] = targets;
    let service = null;
    if (config.mode === "railway" && LEGACY_MERGED_SERVICES.has(rawTarget)) {
      const configuredLegacy = yield* buildLegacyRailwayRegistry([rawTarget]);
      service = configuredLegacy.get(rawTarget) ?? null;
    } else {
      const normalizedTarget = normalizeServiceTarget(rawTarget);
      service = registry.get(normalizedTarget) ?? null;
    }
    if (!service) {
      return yield* Effect.fail(
        new Error(
          `Unknown service "${rawTarget}". Available: ${[...registry.keys()].join(", ")}`,
        ),
      );
    }

    const forwardedArgs = stripExecInternalArgs(
      process.argv.slice(3),
      VALUE_FLAGS,
    );
    const plan = yield* prepareServiceExecPlan({
      config,
      service,
      rawTarget,
      forwardedArgs,
      execPid,
      cliPath,
    });
    writeAllSync(planFd, plan);
    return;
  }

  if (command === "start") {
    const isLegacyRailwaySingleService =
      config.mode === "railway" &&
      flags["no-deps"] === true &&
      targets.length > 0 &&
      targets.every((target) => LEGACY_MERGED_SERVICES.has(target));

    if (isLegacyRailwaySingleService) {
      const configuredLegacy = yield* buildLegacyRailwayRegistry(targets);
      yield* startServices({
        config,
        registry: configuredLegacy,
        targets,
        foreground: flags.foreground === true,
        noDeps: true,
      });
      return;
    }

    yield* startServices({
      config,
      registry,
      targets: targets.length > 0 ? normalizeUniqueTargets(targets) : ["all"],
      foreground: flags.foreground === true,
      noDeps: flags["no-deps"] === true,
    });
    return;
  }

  if (command === "stop" || command === "down") {
    yield* stopServices({
      config,
      registry,
      targets: targets.length > 0 ? normalizeUniqueTargets(targets) : ["all"],
    });
    return;
  }

  if (command === "status") {
    const rows = yield* getServicesStatus({ config, registry });
    if (flags.json === true) {
      process.stdout.write(`${JSON.stringify(rows, null, 2)}\n`);
      return;
    }
    const header = `${"SERVICE".padEnd(22)} ${"STATE".padEnd(9)} ${"HEALTH".padEnd(9)} ${"PID".padEnd(8)} ${"PORT".padEnd(7)} LOG`;
    process.stdout.write(`${header}\n`);
    for (const row of rows) {
      const healthLabel =
        row.state === "running"
          ? row.healthy
            ? "healthy"
            : "unhealthy"
          : row.state === "sleeping"
            ? "armed"
            : row.state === "starting"
              ? "waking"
              : row.state === "stopping"
                ? "stopping"
                : row.state === "error"
                  ? "error"
                  : "-";
      process.stdout.write(
        `${row.name.padEnd(22)} ${row.state.padEnd(9)} ${healthLabel.padEnd(9)} ${String(row.pid ?? "-").padEnd(8)} ${String(row.port ?? "-").padEnd(7)} ${row.logPath}\n`,
      );
    }
    return;
  }

  if (command === "logs") {
    const [rawServiceName] = targets;
    if (!rawServiceName) {
      return yield* Effect.fail(
        new Error("Usage: logs <service> [--follow] [--lines N]"),
      );
    }
    const serviceName = normalizeServiceTarget(rawServiceName);
    yield* tailServiceLogs({
      config,
      serviceName,
      follow: flags.follow === true,
      lines: typeof flags.lines === "string" ? Number(flags.lines) : 80,
    });
    return;
  }

  if (command === "functions") {
    yield* runFunctionsWatch({ config, flags });
    return;
  }

  return yield* Effect.fail(
    new Error(`Unknown command "${command}". Run with --help for usage.`),
  );
});
