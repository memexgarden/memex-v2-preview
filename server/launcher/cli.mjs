#!/usr/bin/env node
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
import { loadLauncherConfig, readJson } from "./config.mjs";
import {
  installPrograms,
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

async function withStartupLock(stateDir, fn) {
  await mkdir(stateDir, { recursive: true, mode: 0o700 });
  const lockDir = path.join(stateDir, "startup.lock");
  const temporaryLockDir = await mkdtemp(`${lockDir}-`);
  try {
    await writeFile(
      path.join(temporaryLockDir, "owner.json"),
      JSON.stringify({ pid: process.pid }),
      { mode: 0o600 },
    );
    try {
      // Rename replaces an empty directory but cannot replace a published lock.
      await rename(temporaryLockDir, lockDir);
    } catch (error) {
      if (error?.code !== "EEXIST" && error?.code !== "ENOTEMPTY") {
        throw error;
      }
      const owner = await readJson(path.join(lockDir, "owner.json"));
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
        throw new Error(`Backend setup is already running (PID ${owner.pid}).`);
      }
      await rm(lockDir, { recursive: true, force: true });
      await rename(temporaryLockDir, lockDir);
    }
  } finally {
    await rm(temporaryLockDir, { recursive: true, force: true });
  }
  try {
    return await fn();
  } finally {
    await rm(lockDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function main() {
  const { positionals, flags } = parseArgs(process.argv.slice(2));
  const [command, ...targets] = positionals;

  if (!command || command === "help" || flags.help) {
    printHelp();
    return;
  }

  if (command === "manifest") {
    const platform = detectPlatform();
    const manifest = await loadManifest();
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
      throw new Error(
        `setup command is only supported in --mode railway (got "${mode}"). For VPS setup, run client/touchpoints/self-hosting/setup/configure.mjs.`,
      );
    }
    const summary = await runRailwaySetup({
      env: process.env,
      skipDeploys: flags["skip-deploys"] === true,
    });
    if (flags.json === true) {
      process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
    }
    return;
  }

  const config = await loadLauncherConfig({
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
      await installPrograms({
        cacheDir: config.cacheDir,
        targets: binaryTargets,
        force: flags.force === true,
        includeOptional: flags["no-optional"] !== true,
      });
    }
    if (wantsNodeDeps) {
      await installSelfHostedNodeDependencies({
        repoRoot: config.repoRoot,
        nodeBin: config.nodeBin,
        force: flags.force === true,
      });
    }
    return;
  }

  if (command === "prepare") {
    await prepareStack({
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
      await runPgBackRestBackupOnce({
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
      try {
        await runPgBackRestBackupLoop({
          config,
          signal: controller.signal,
        });
      } finally {
        process.off("SIGINT", onSig);
        process.off("SIGTERM", onSig);
      }
      return;
    }
    throw new Error(
      "Usage: backup <run|loop|config> [--mode railway|self-hosted] [--type full|diff]",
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

    const summary = await migrateFromCompose({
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
    await withStartupLock(config.stateDir, async () => {
      if (command === "reset") {
        const existingRegistry = await applyRuntimeModeOverrides(
          await buildServiceRegistry(config),
          config,
        );
        await stopServices({
          config,
          registry: existingRegistry,
          targets: ["all"],
        });
        await rm(config.pgDataDir, { recursive: true, force: true });
        await rm(path.join(config.stateDir, "migration-status.json"), {
          force: true,
        });
        process.stdout.write(
          `[launcher] Local Postgres data at ${config.pgDataDir} removed (object-storage, Qdrant, and credentials retained); rebuilding local database...\n`,
        );
      }
      await installPrograms({
        cacheDir: config.cacheDir,
        targets: ["all"],
        force: flags.force === true,
        includeOptional: flags["no-optional"] !== true,
      });
      await prepareStack({
        config,
        seed: flags["no-seed"] !== true && flags["skip-seed"] !== true,
        skipRealtime: flags["skip-realtime"] === true,
        skipFunctionsBuild: flags["skip-functions-build"] === true,
      });
      const readyRegistry = await applyRuntimeModeOverrides(
        await buildServiceRegistry(config),
        config,
      );
      await startServices({
        config,
        registry: readyRegistry,
        targets: ["all"],
        foreground: false,
        noDeps: false,
      });
      if (flags["no-seed"] !== true && flags["skip-seed"] !== true) {
        await seedLocalDemoSearch(config);
      }
      process.stdout.write(
        `[launcher] Memex native backend ready — Auth: :${config.ports.auth}, Server: :${config.ports.server}, Functions: :${config.ports.functionsAlwaysOn}/:${config.ports.functionsServerless}, Storage: :${config.ports.storageGateway}, REST/Realtime: :${config.ports.gateway}, Postgres: :${config.ports.postgres}, Object storage: :${config.ports.objectStorage}.\n`,
      );
    });
    return;
  }

  return runServiceCommand({
    command,
    targets,
    flags,
    config,
    cliPath: CLI_PATH,
  });
}

main().catch((error) => {
  process.stderr.write(
    `[launcher] ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
});
