import { spawn } from "child_process";
import process from "node:process";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import {
  getExtensionWatchBuildCommand,
  stopStaleExtensionDevWatchers,
} from "./extension-dev-build-output.mjs";
import { createDevProcessLifecycle } from "../../../../scripts/dev/dev-process-lifecycle.mjs";

const __dirname = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const rootDir = resolve(__dirname, "..");
const shouldIncludeOptions = (value) =>
  value === "true" || value === "1" || value === "yes";
const shouldUseFullBundleContentScript = (value) =>
  value === "true" || value === "1" || value === "yes";
const shouldSkipWatch = (value) =>
  value === "true" || value === "1" || value === "yes";

function getBinPath(command) {
  return resolve(rootDir, "node_modules/.bin", command);
}

function getExtensionBuildTargets({ includeOptions, useHybridContentScript }) {
  return [
    useHybridContentScript ? "content-script-dev-shell" : "content-script",
    useHybridContentScript ? "content-script-ui-dev" : "content-script-ui",
    "pdf-probe",
    "twitter-main-world",
    "background",
    "offscreen-latex",
    ...(includeOptions ? ["options"] : []),
  ];
}

async function main() {
  const mode = process.env.MODE || "development";
  const env = {
    ...process.env,
    MEMEX_EXTENSION_DEV_WATCH: "true",
    NO_CLEAN: "true",
  };
  const includeOptions = shouldIncludeOptions(process.env.INCLUDE_OPTIONS);
  const useHybridContentScript = !shouldUseFullBundleContentScript(
    process.env.FULL_BUNDLE_CONTENT_SCRIPT,
  );
  const skipLintWatch = shouldSkipWatch(process.env.SKIP_LINT_WATCH);
  const skipTypecheckWatch = shouldSkipWatch(process.env.SKIP_TYPECHECK_WATCH);
  const extensionBuildTargets = getExtensionBuildTargets({
    includeOptions,
    useHybridContentScript,
  });
  let isCleaningUp = false;

  function cleanup() {
    if (isCleaningUp) {
      return;
    }
    isCleaningUp = true;
    lifecycle.terminateAll("SIGTERM");
    setTimeout(() => {
      lifecycle.terminateAll("SIGKILL");
      lifecycle.disarm();
      process.exit(0);
    }, 1000).unref();
  }

  const lifecycle = createDevProcessLifecycle({
    label: "dev:ext",
    onCleanup: cleanup,
  });

  const run = (command, args, options = {}) => {
    const child = spawn(command, args, {
      stdio: "inherit",
      cwd: __dirname,
      detached: true,
      ...options,
    });
    lifecycle.trackChild(child);
    return child;
  };

  const runWatchBuild = (target) => {
    const watchBuild = getExtensionWatchBuildCommand({
      mode,
      rootDir,
      target,
    });
    run(watchBuild.command, watchBuild.args, {
      env: { ...env, ...watchBuild.env },
    });
  };

  await stopStaleExtensionDevWatchers({
    appDir: __dirname,
    lockScope: "extension",
    logPrefix: "dev:ext",
    rootDir,
    targets: extensionBuildTargets,
  });

  if (!skipTypecheckWatch) {
    run(
      process.execPath,
      [
        resolve(rootDir, "scripts/checks/tsc-watch-reporter.mjs"),
        "--project",
        resolve(__dirname, "tsconfig.checker.json"),
      ],
      {
        // A soft limit for the Go GC of tsc 7. A full client check
        // peaks at ~3 GB live; without it a watcher idles at ~4.3 GB,
        // with it at ~2.9 GB, and a check takes as long.
        env: { ...env, GOMEMLIMIT: env.GOMEMLIMIT ?? "3584MiB" },
      },
    );
  }

  if (!skipLintWatch) {
    run(
      process.execPath,
      [
        resolve(rootDir, "scripts/dev/lint-on-save.mjs"),
        "--watch",
        "src",
        "--watch",
        "../common",
        "--ext",
        "ts,tsx",
        "--",
        getBinPath("oxlint"),
      ],
      { env },
    );
  }

  run(
    process.execPath,
    [
      resolve(
        __dirname,
        "touchpoints/extension/scripts/watch-extension-static.mjs",
      ),
    ],
    { env: { ...env, MODE: mode } },
  );

  for (const target of extensionBuildTargets) {
    runWatchBuild(target);
  }

  process.on("SIGINT", cleanup);
  process.on("SIGTERM", cleanup);
  process.on("SIGHUP", cleanup);

  process.on("exit", () => {
    lifecycle.terminateAll("SIGTERM");
  });
}

main();
