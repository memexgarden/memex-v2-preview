import { Effect } from "effect";
import { io } from "./io.mjs";
import { unwatchFile, watchFile } from "node:fs";
import path from "node:path";
import process from "node:process";
import { loadLauncherConfigEffect } from "./config.mjs";
import {
  NATIVE_SOCKET_SLEEP_SERVICES,
  shouldWatchLocalRuntime,
} from "./socket-sleep.mjs";
import { applyRuntimeModeOverrides } from "./service-overrides.mjs";
import { buildServiceRegistry } from "./services.mjs";
import { startServices, stopServices, tailServiceLogs } from "./supervisor.mjs";

const reloadServices = Effect.fnUntraced(function* ({
  config,
  flags,
  targets,
}) {
  const freshConfig = yield* loadLauncherConfigEffect({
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
  const freshRegistry = yield* applyRuntimeModeOverrides(
    yield* buildServiceRegistry(freshConfig),
    freshConfig,
  );
  yield* stopServices({
    config: freshConfig,
    registry: freshRegistry,
    targets,
  });
  yield* startServices({
    config: freshConfig,
    registry: freshRegistry,
    targets,
    foreground: false,
    noDeps: true,
  });
});

// `reload` returns the Effect that restarts the given services. The returned
// `cleanup` stops watching, and `settled` waits for a restart in progress.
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
        .then(() => {
          if (stopped || pendingServices.size === 0) return;
          const targets = [...pendingServices];
          pendingServices.clear();
          process.stdout.write(
            `[launcher] Reloading ${targets.join(", ")} after bundle/config change...\n`,
          );
          return Effect.runPromise(reload(targets));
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

  return {
    cleanup: () => {
      stopped = true;
      if (debounceTimer) clearTimeout(debounceTimer);
      for (const watchPath of watchedServices.keys()) {
        unwatchFile(watchPath);
      }
    },
    settled: io(() => reloadChain),
  };
}

export const runFunctionsWatch = Effect.fnUntraced(function* ({
  config,
  flags,
}) {
  const { cleanup, settled } = watchServiceBundles({
    config,
    reload: (targets) => reloadServices({ config, flags, targets }),
  });
  process.once("SIGINT", cleanup);
  process.once("SIGTERM", cleanup);

  yield* Effect.ensuring(
    tailServiceLogs({ config, serviceName: "core", follow: true, lines: 40 }),
    Effect.gen(function* () {
      cleanup();
      yield* settled;
    }),
  );
});
