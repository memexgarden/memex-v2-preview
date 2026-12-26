import { Effect } from "effect";
import { io } from "./io.mjs";
import { oldestFileMtimeMs, newestMtimeMs } from "./runtime-mtimes.mjs";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

export function run(command, args, { cwd, env = {}, inherit = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, ...env },
      stdio: inherit ? "inherit" : ["ignore", "pipe", "pipe"],
    });
    let output = "";
    if (!inherit) {
      child.stdout.on("data", (chunk) => {
        output += chunk;
      });
      child.stderr.on("data", (chunk) => {
        output += chunk;
      });
    }
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) resolve(output);
      else {
        reject(
          new Error(
            `${command} ${args.join(" ")} exited with ${code}${output ? `:\n${output.slice(-2000)}` : ""}`,
          ),
        );
      }
    });
  });
}

export const seedLocalDatabase = Effect.fnUntraced(
  function* (config, psqlBin, log) {
    const sqlPaths = config.localDbConfig.db?.seed?.sql_paths ?? [];
    if (sqlPaths.length > 0) {
      log(`Applying ${sqlPaths.length} local development seed SQL file(s)...`);
      yield* io(() =>
        run(
          psqlBin,
          [
            config.superuserDatabaseUrl,
            "-v",
            "ON_ERROR_STOP=1",
            ...sqlPaths.flatMap((filename) => [
              "-f",
              path.join(config.repoRoot, "server/database", filename),
            ]),
          ],
          { cwd: config.repoRoot },
        ),
      );
    }
    yield* seedLocalObjectStorage(config, log);
    const modelSeedScript = path.join(
      config.repoRoot,
      "scripts/dev/seed-openrouter-model-catalog.mjs",
    );
    // An isolated test backend gets the recorded list of models.
    const providerPreload =
      config.isolatedEnv && config.env.MEMEX_LAUNCHER_PROVIDER_PRELOAD
        ? ["--import", config.env.MEMEX_LAUNCHER_PROVIDER_PRELOAD]
        : [];
    if (existsSync(modelSeedScript)) {
      log("Seeding local OpenRouter model catalog...");
      yield* io(() =>
        run(config.nodeBin, [...providerPreload, modelSeedScript], {
          cwd: config.repoRoot,
          env: {
            MEMEX_LOCAL_DATABASE_URL: config.superuserDatabaseUrl,
            MEMEX_PSQL_BIN: psqlBin,
          },
        }),
      );
    }
  },
);

// Text search needs the API and Qdrant, both offline during SQL seeding.
// Without `items` it only makes the empty search collection. The marker stays
// away, so a later start can still index the items.
export const seedLocalDemoSearch = Effect.fnUntraced(function* (
  config,
  { items = true } = {},
) {
  if (config.mode !== "local") return;
  const marker = path.join(config.pgDataDir, ".landing-demo-search-seeded");
  if (
    !existsSync(path.join(config.pgDataDir, ".seeded")) ||
    existsSync(marker)
  ) {
    return;
  }
  yield* io(() =>
    run(
      config.nodeBin,
      [
        "--import",
        "tsx",
        "server/scripts/dev/seed-landing-demo-search.ts",
        ...(items ? [] : ["--collection-only"]),
      ],
      {
        cwd: config.repoRoot,
        // The script reads the credentials and ports of this stack, not of
        // the default dev backend (an e2e namespace has its own home).
        env: {
          TSX_TSCONFIG_PATH: "server/tsconfig.json",
          MEMEX_LAUNCHER_HOME: config.homeDir,
          MEMEX_LAUNCHER_DATA_DIR: config.dataDir,
          MEMEX_ENV_FILE: config.envFilePath,
          MEMEX_LAUNCHER_PORT_OFFSET: String(config.portOffset),
        },
        inherit: true,
      },
    ),
  );
  if (items) yield* io(() => writeFile(marker, new Date().toISOString()));
});

// Seeded items keep their content bodies, PDFs, and images in object storage,
// laid out under <memex-bucket>/<object-path> to match storage-gateway's
// objectKey() layout. versitygw's posix backend serves S3 keys directly as
// files under <posix.dir>/<bucket>/.
const seedLocalObjectStorage = Effect.fnUntraced(function* (config, log) {
  const sourceDir = path.join(
    config.repoRoot,
    "server/database/seed/object-storage",
  );
  if (!existsSync(sourceDir)) return;
  if (config.objectStorage.backend !== "posix") {
    return yield* Effect.fail(
      new Error(
        "Seeding demo object storage needs the posix object storage backend; " +
          `this install uses "${config.objectStorage.backend}".`,
      ),
    );
  }
  log("Copying demo object storage files into local object storage...");
  const targetDir = path.join(
    config.objectStorage.posix.dir,
    config.objectStorage.bucket,
  );
  yield* io(() => mkdir(targetDir, { recursive: true }));
  yield* io(() => cp(sourceDir, targetDir, { recursive: true }));
});

export const ensureLocalRuntimeBuilt = Effect.fnUntraced(
  function* (config, log) {
    const customRuntimeRoot = config.env.MEMEX_RUNTIME_ROOT?.trim();
    const baseRoot =
      customRuntimeRoot ||
      path.join(config.repoRoot, "dist/server/self-hosted");
    const functionsRoot = path.join(baseRoot, "functions");
    const runtimeRoot = path.join(baseRoot, "runtime");
    const functionArtifacts = [
      path.join(functionsRoot, "server.mjs"),
      path.join(functionsRoot, "always-on/manifest.json"),
      path.join(functionsRoot, "serverless/manifest.json"),
    ];
    const runtimeArtifacts = [
      path.join(runtimeRoot, "core-error-handler.js"),
      path.join(runtimeRoot, "core-idle-waker.js"),
      path.join(runtimeRoot, "server.js"),
      path.join(runtimeRoot, "workers.js"),
      path.join(runtimeRoot, "provider-runtime.js"),
    ];

    if (customRuntimeRoot) {
      const missing = [...functionArtifacts, ...runtimeArtifacts].filter(
        (filePath) => !existsSync(filePath),
      );
      if (missing.length > 0) {
        return yield* Effect.fail(
          new Error(
            `MEMEX_RUNTIME_ROOT is set to ${customRuntimeRoot}, but required bundle(s) are missing: ${missing.join(", ")}`,
          ),
        );
      }
      return;
    }

    const oldestFunctionsMtime = oldestFileMtimeMs(functionArtifacts);
    const oldestRuntimeMtime = oldestFileMtimeMs(runtimeArtifacts);
    const sharedSourceMtime = newestMtimeMs([
      path.join(config.repoRoot, "server/src"),
      path.join(config.repoRoot, "common/src"),
      path.join(
        config.repoRoot,
        "scripts/build-tools/build-self-hosted-runtime.mjs",
      ),
    ]);
    const functionsSourceMtime = Math.max(
      sharedSourceMtime,
      newestMtimeMs([
        path.join(config.repoRoot, "server/functions"),
        path.join(config.repoRoot, "server/services/railway/functions"),
      ]),
    );
    const runtimeSourceMtime = Math.max(
      sharedSourceMtime,
      newestMtimeMs([
        path.join(
          config.repoRoot,
          "server/services/railway/provider-runtime/src",
        ),
      ]),
    );

    const needsFunctions =
      oldestFunctionsMtime === null ||
      functionsSourceMtime > oldestFunctionsMtime;
    const needsRuntime =
      oldestRuntimeMtime === null || runtimeSourceMtime > oldestRuntimeMtime;
    if (!needsFunctions && !needsRuntime) return;

    log("Building local Node runtime and functions bundles...");
    yield* io(() =>
      run(
        config.nodeBin,
        [
          path.join(
            config.repoRoot,
            "scripts/build-tools/build-self-hosted-runtime.mjs",
          ),
          "--development",
          ...(needsFunctions ? ["--functions"] : []),
        ],
        { cwd: config.repoRoot, inherit: true },
      ),
    );
  },
);
