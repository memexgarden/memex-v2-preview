#!/usr/bin/env node
import { Effect } from "effect";
import { io, guarded } from "./io.mjs";
import { assertSafeLocalReset } from "./local-reset-safety.mjs";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import {
  renderPgBackRestConfig,
  runPgBackRestBackupLoop,
  runPgBackRestBackupOnce,
} from "./backup.mjs";
import { loadLauncherConfigEffect, readJson } from "./config.mjs";
import {
  installProgramsEffect,
  installSelfHostedNodeDependencies,
} from "./installer.mjs";
import { detectPlatform, loadManifest } from "./manifest.mjs";
import { migrateFromCompose } from "./migrate-from-compose.mjs";
import { prepareStack, seedLocalDemoSearch } from "./prepare.mjs";
import { runRailwaySetup } from "./railway-setup.mjs";
import { applyRuntimeModeOverrides } from "./service-overrides.mjs";
import { buildServiceRegistry } from "./services.mjs";
import { startServices, stopServices } from "./supervisor.mjs";
import { parseArgs, printHelp } from "./cli-options.mjs";
import { runServiceCommand } from "./service-commands.mjs";

const CLI_PATH = fileURLToPath(import.meta.url);

const withStartupLock = Effect.fnUntraced(function* (stateDir, fn) {
  yield* io(() => mkdir(stateDir, { recursive: true, mode: 0o700 }));
  const lockDir = path.join(stateDir, "startup.lock");
  const temporaryLockDir = yield* io(() => mkdtemp(`${lockDir}-`));
  yield* Effect.ensuring(
    Effect.gen(function* () {
      yield* io(() =>
        writeFile(
          path.join(temporaryLockDir, "owner.json"),
          JSON.stringify({ pid: process.pid }),
          { mode: 0o600 },
        ),
      );
      try {
        // Rename replaces an empty directory but cannot replace a published lock.
        yield* guarded(io(() => rename(temporaryLockDir, lockDir)));
      } catch (error) {
        if (error?.code !== "EEXIST" && error?.code !== "ENOTEMPTY") {
          throw error;
        }
        const owner = yield* guarded(
          readJson(path.join(lockDir, "owner.json")),
        );
        if (!Number.isInteger(owner?.pid) || owner.pid <= 0) {
          throw new Error(
            `Cannot determine who holds the backend setup lock at ${lockDir}.`,
          );
        }
        let live = false;
        try {
          process.kill(owner.pid, 0);
          live = true;
        } catch (error) {
          if (error?.code !== "ESRCH") throw error;
        }
        if (live) {
          throw new Error(
            `Backend setup is already running (PID ${owner.pid}).`,
          );
        }
        yield* guarded(io(() => rm(lockDir, { recursive: true, force: true })));
        yield* guarded(io(() => rename(temporaryLockDir, lockDir)));
      }
    }),
    io(() => rm(temporaryLockDir, { recursive: true, force: true })),
  );
  return yield* Effect.ensuring(
    fn(),
    io(() => rm(lockDir, { recursive: true, force: true }).catch(() => {})),
  );
});

const main = Effect.fnUntraced(function* () {
  const { positionals, flags } = parseArgs(process.argv.slice(2));
  const [command, ...targets] = positionals;

  if (!command || command === "help" || flags.help) {
    printHelp();
    return;
  }

  if (command === "manifest") {
    const platform = detectPlatform();
    const manifest = yield* loadManifest();
    process.stdout.write(
      `${JSON.stringify({ platform, ...manifest }, null, 2)}\n`,
    );
    return;
  }

  if (command === "setup") {
    const mode =
      typeof flags.mode === "string"
        ? flags.mode
        : process.env.MEMEX_LAUNCHER_MODE ||
          (process.env.RAILWAY_SERVICE_ID ? "railway" : "local");
    if (mode !== "railway") {
      return yield* Effect.fail(
        new Error(
          `setup command is only supported in --mode railway (got "${mode}"). For VPS setup, run client/touchpoints/self-hosting/setup/configure.mjs.`,
        ),
      );
    }
    const summary = yield* runRailwaySetup({
      env: process.env,
      skipDeploys: flags["skip-deploys"] === true,
    });
    if (flags.json === true) {
      process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
    }
    return;
  }

  const config = yield* loadLauncherConfigEffect({
    repoRoot:
      typeof flags["repo-root"] === "string" ? flags["repo-root"] : undefined,
    mode:
      typeof flags.mode === "string"
        ? flags.mode
        : command === "systemd"
          ? "self-hosted"
          : undefined,
    serviceEnvOnly: flags["service-env-only"] === true,
    homeDir: typeof flags.home === "string" ? flags.home : undefined,
    cacheDir:
      typeof flags["cache-dir"] === "string" ? flags["cache-dir"] : undefined,
    dataDir:
      typeof flags["data-dir"] === "string" ? flags["data-dir"] : undefined,
    stateDir:
      typeof flags["state-dir"] === "string" ? flags["state-dir"] : undefined,
    envFile:
      typeof flags["env-file"] === "string" ? flags["env-file"] : undefined,
    portOffset:
      typeof flags["port-offset"] === "string"
        ? Number(flags["port-offset"])
        : undefined,
  });

  if (command === "env") {
    process.stdout.write(
      `${JSON.stringify(
        {
          mode: config.mode,
          homeDir: config.homeDir,
          envFile: config.envFilePath,
          cacheDir: config.cacheDir,
          dataDir: config.dataDir,
          stateDir: config.stateDir,
          nodeBin: config.nodeBin,
          portOffset: config.portOffset,
          ports: config.ports,
          endpoints: {
            api: config.apiOrigin,
            publicOrigin: config.publicOrigin,
            server: config.serverOrigin,
            auth: config.authOrigin,
            objectStorage: config.objectStorage.endpoint,
            storage: config.storageOrigin,
            functionsAlwaysOn: config.alwaysOnFunctionsOrigin,
            functionsServerless: config.serverlessFunctionsOrigin,
            workers: config.workersOrigin,
            providerRuntime: config.providerOrigin,
            qdrant: config.qdrantUrl,
          },
          objectStorage: {
            backend: config.objectStorage.backend,
            source: config.objectStorage.source,
            endpoint: config.objectStorage.endpoint,
            region: config.objectStorage.region,
            bucket: config.objectStorage.bucket,
            ...(config.objectStorage.backend === "posix"
              ? {
                  posixDir: config.objectStorage.posix.dir,
                  ...(config.objectStorage.posix.sidecarDir
                    ? {
                        sidecarDir: config.objectStorage.posix.sidecarDir,
                      }
                    : {}),
                }
              : {
                  s3Endpoint: config.objectStorage.s3.endpoint || null,
                  s3Region: config.objectStorage.s3.region,
                  s3ForcePathStyle: config.objectStorage.s3.forcePathStyle,
                  s3DisableDataIntegrityCheck:
                    config.objectStorage.s3.disableDataIntegrityCheck,
                }),
          },
        },
        null,
        2,
      )}\n`,
    );
    return;
  }

  if (command === "install") {
    const requestedTargets = targets.length > 0 ? targets : ["all"];
    const wantsNodeDepsOnly =
      requestedTargets.length === 1 && requestedTargets[0] === "node-deps";
    const binaryTargets = requestedTargets.filter((t) => t !== "node-deps");
    const wantsNodeDeps =
      flags["skip-node-deps"] !== true &&
      (requestedTargets.includes("node-deps") ||
        flags["node-deps"] === true ||
        (config.mode === "self-hosted" &&
          (binaryTargets.length === 0 || binaryTargets.includes("all"))));

    if (!wantsNodeDepsOnly && binaryTargets.length > 0) {
      yield* installProgramsEffect({
        cacheDir: config.cacheDir,
        targets: binaryTargets,
        force: flags.force === true,
        includeOptional: flags["no-optional"] !== true,
      });
    }
    if (wantsNodeDeps) {
      yield* installSelfHostedNodeDependencies({
        repoRoot: config.repoRoot,
        nodeBin: config.nodeBin,
        force: flags.force === true,
      });
    }
    return;
  }

  if (command === "prepare") {
    yield* prepareStack({
      config,
      seed: flags["no-seed"] !== true && flags["skip-seed"] !== true,
      skipRealtime: flags["skip-realtime"] === true,
      skipFunctionsBuild: flags["skip-functions-build"] === true,
    });
    return;
  }

  if (command === "backup") {
    const [subcommand] = targets;
    if (subcommand === "config") {
      process.stdout.write(renderPgBackRestConfig(config));
      return;
    }
    if (subcommand === "run") {
      yield* runPgBackRestBackupOnce({
        config,
        forceType: typeof flags.type === "string" ? flags.type : null,
      });
      return;
    }
    if (subcommand === "loop") {
      const controller = new AbortController();
      const onSig = () => controller.abort();
      process.once("SIGINT", onSig);
      process.once("SIGTERM", onSig);
      yield* Effect.ensuring(
        runPgBackRestBackupLoop({
          config,
          signal: controller.signal,
        }),
        Effect.sync(() => {
          process.off("SIGINT", onSig);
          process.off("SIGTERM", onSig);
        }),
      );
      return;
    }
    return yield* Effect.fail(
      new Error(
        "Usage: backup <run|loop|config> [--mode railway|self-hosted] [--type full|diff]",
      ),
    );
  }

  if (command === "migrate-from-compose") {
    const sourceS3 =
      typeof flags["source-s3-endpoint"] === "string"
        ? {
            endpoint: flags["source-s3-endpoint"],
            region:
              typeof flags["source-s3-region"] === "string"
                ? flags["source-s3-region"]
                : "garage",
            bucket:
              typeof flags["source-s3-bucket"] === "string"
                ? flags["source-s3-bucket"]
                : "memex-media",
            accessKeyId:
              typeof flags["source-s3-access-key-id"] === "string"
                ? flags["source-s3-access-key-id"]
                : "",
            secretAccessKey:
              typeof flags["source-s3-secret-access-key"] === "string"
                ? flags["source-s3-secret-access-key"]
                : "",
          }
        : null;

    const summary = yield* migrateFromCompose({
      config,
      composeDir:
        typeof flags["compose-dir"] === "string" ? flags["compose-dir"] : null,
      targetEnvFile:
        typeof flags["target-env-file"] === "string"
          ? flags["target-env-file"]
          : null,
      sourceDbUrl:
        typeof flags["source-db-url"] === "string"
          ? flags["source-db-url"]
          : null,
      sourceS3,
      skipComposeDown:
        flags["skip-compose-down"] === true ||
        flags["read-only-source"] === true,
    });
    if (flags.json === true) {
      process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
    }
    return;
  }

  if (command === "up" || command === "reset") {
    if (command === "reset") {
      assertSafeLocalReset(config);
    }
    yield* withStartupLock(
      config.stateDir,
      Effect.fnUntraced(function* () {
        if (command === "reset") {
          const existingRegistry = yield* applyRuntimeModeOverrides(
            yield* buildServiceRegistry(config),
            config,
          );
          yield* stopServices({
            config,
            registry: existingRegistry,
            targets: ["all"],
          });
          yield* io(() =>
            rm(config.pgDataDir, { recursive: true, force: true }),
          );
          yield* io(() =>
            rm(path.join(config.stateDir, "migration-status.json"), {
              force: true,
            }),
          );
          process.stdout.write(
            `[launcher] Local Postgres data at ${config.pgDataDir} removed (object-storage, Qdrant, and credentials retained); rebuilding local database...\n`,
          );
        }
        yield* installProgramsEffect({
          cacheDir: config.cacheDir,
          targets: ["all"],
          force: flags.force === true,
          includeOptional: flags["no-optional"] !== true,
        });
        yield* prepareStack({
          config,
          seed: flags["no-seed"] !== true && flags["skip-seed"] !== true,
          skipRealtime: flags["skip-realtime"] === true,
          skipFunctionsBuild: flags["skip-functions-build"] === true,
        });
        const readyRegistry = yield* applyRuntimeModeOverrides(
          yield* buildServiceRegistry(config),
          config,
        );
        yield* startServices({
          config,
          registry: readyRegistry,
          targets: ["all"],
          foreground: false,
          noDeps: false,
        });
        if (flags["no-seed"] !== true && flags["skip-seed"] !== true) {
          yield* seedLocalDemoSearch(config, {
            items: flags["no-demo-search"] !== true,
          });
        }
        process.stdout.write(
          `[launcher] Memex native backend ready — Auth: :${config.ports.auth}, Server: :${config.ports.server}, Functions: :${config.ports.functionsAlwaysOn}/:${config.ports.functionsServerless}, Storage: :${config.ports.storageGateway}, REST/Realtime: :${config.ports.gateway}, Postgres: :${config.ports.postgres}, Object storage: :${config.ports.objectStorage}.\n`,
        );
      }),
    );
    return;
  }

  return yield* runServiceCommand({
    command,
    targets,
    flags,
    config,
    cliPath: CLI_PATH,
  });
});

Effect.runPromise(main()).catch((error) => {
  process.stderr.write(
    `[launcher] ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
});
