import { unwatchFile, watchFile } from "node:fs";
import path from "node:path";
import process from "node:process";
import { loadLauncherConfig } from "./config.mjs";
import {
  NATIVE_SOCKET_SLEEP_SERVICES,
  shouldWatchLocalRuntime,
} from "./idle-sleep.mjs";
import { applyRuntimeModeOverrides } from "./service-overrides.mjs";
import { buildServiceRegistry } from "./services.mjs";
import { startServices, stopServices } from "./supervisor.mjs";
import { tailServiceLogs } from "./tail-service-logs.mjs";

async function reloadServices({ config, flags, targets }) {
  const freshConfig = await loadLauncherConfig({
    repoRoot: config.repoRoot,
    mode: config.mode,
    homeDir: config.homeDir,
    cacheDir: config.cacheDir,
    dataDir: config.dataDir,
    stateDir: config.stateDir,
    envFile:
      typeof flags["env-file"] === "string" ? flags["env-file"] : undefined,
    portOffset: config.portOffset,
  });
  const freshRegistry = await applyRuntimeModeOverrides(
    await buildServiceRegistry(freshConfig),
    freshConfig,
  );
  await stopServices({
    config: freshConfig,
    registry: freshRegistry,
    targets,
  });
  await startServices({
    config: freshConfig,
    registry: freshRegistry,
    targets,
    foreground: false,
    noDeps: true,
  });
}

/** Calls `reload` with the services whose bundle or config changed. Returns a stop function. */
export function watchServiceBundles({ config, reload }) {
  const corePaths = [
    path.join(config.repoRoot, "server/functions/functions.json"),
    path.join(config.repoRoot, "server/services/local/.env"),
    path.join(config.repoRoot, "server/functions/.env"),
    path.join(config.repoRoot, "server/.env.local"),
    path.join(
      config.repoRoot,
      "dist/server/self-hosted/functions/always-on/manifest.json",
    ),
    path.join(
      config.repoRoot,
      "dist/server/self-hosted/functions/serverless/manifest.json",
    ),
  ];
  const watchedServices = new Map(
    corePaths.map((watchPath) => [watchPath, "core"]),
  );
  // Without idle sleep `node --watch` restarts these two on a new bundle.
  if (!shouldWatchLocalRuntime(config)) {
    const runtimeRoot =
      config.env.MEMEX_RUNTIME_ROOT?.trim() ||
      path.join(config.repoRoot, "dist/server/self-hosted");
    for (const serviceName of NATIVE_SOCKET_SLEEP_SERVICES) {
      watchedServices.set(
        path.join(runtimeRoot, `runtime/${serviceName}.js`),
        serviceName,
      );
    }
  }
  const pendingServices = new Set();
  let debounceTimer = null;
  let reloadChain = Promise.resolve();
  let stopped = false;

  const scheduleReload = (changedService) => {
    if (stopped) return;
    pendingServices.add(changedService);
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      reloadChain = reloadChain
        .then(async () => {
          if (stopped || pendingServices.size === 0) return;
          const targets = [...pendingServices];
          pendingServices.clear();
          process.stdout.write(
            `[launcher] Reloading ${targets.join(", ")} after bundle/config change...\n`,
          );
          await reload(targets);
        })
        .catch((error) => {
          process.stderr.write(
            `[launcher] Functions reload failed: ${error instanceof Error ? error.message : String(error)}\n`,
          );
        });
    }, 800);
  };

  for (const [watchPath, serviceName] of watchedServices) {
    watchFile(watchPath, { interval: 500 }, (curr, prev) => {
      if (curr.mtimeMs !== prev.mtimeMs || curr.size !== prev.size) {
        scheduleReload(serviceName);
      }
    });
  }

  return async () => {
    stopped = true;
    if (debounceTimer) clearTimeout(debounceTimer);
    for (const watchPath of watchedServices.keys()) {
      unwatchFile(watchPath);
    }
    await reloadChain;
  };
}

export async function runFunctionsWatch({ config, flags }) {
  const stop = watchServiceBundles({
    config,
    reload: (targets) => reloadServices({ config, flags, targets }),
  });
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);

  try {
    await tailServiceLogs({
      config,
      serviceName: "core",
      follow: true,
      lines: 40,
    });
  } finally {
    await stop();
  }
}
