import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import {
  copyFile,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import {
  COMPONENT_NAMES,
  STAGING_ARTIFACT_SCHEMA_VERSION,
  computeStagingStateInputs,
} from "./staging-components.mjs";

const execFileAsync = promisify(execFile);

// Loaded lazily so all-cache-hit packaging needs no installed packages.
export async function buildFunctionsComponent(outDir, options) {
  const { buildFunctionsComponent: build } =
    await import("./build-staging-functions.mjs");
  return build(outDir, options);
}

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

async function hashFile(filePath) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest("hex");
}

function runInherit(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: repoRoot,
      stdio: "inherit",
      ...options,
    });
    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (code === 0) resolve();
      else
        reject(
          new Error(
            `${path.basename(command)} ${args.join(" ")} exited with ${signal ?? code}`,
          ),
        );
    });
  });
}

async function prepareWebOutDir(outDir) {
  await rm(outDir, { recursive: true, force: true });
  await mkdir(path.dirname(outDir), { recursive: true });
}

function spawnWebBuild(outDir) {
  return runInherit("pnpm", ["run", "build:self-hosted:web"], {
    env: {
      ...process.env,
      MEMEX_WEB_OUT_DIR: outDir,
    },
  });
}

export async function buildWebComponent(outDir) {
  await prepareWebOutDir(outDir);
  await spawnWebBuild(outDir);
}

export async function buildRuntimeComponent(outDir) {
  const { build: esbuild } = await import("esbuild");
  const debugBuild = process.env.MEMEX_SELF_HOSTED_DEBUG_BUILD === "true";
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  await esbuild({
    absWorkingDir: repoRoot,
    entryPoints: {
      server: "server/src/runtime/self-hosted/index.ts",
      "core-error-handler":
        "server/src/features/core/errors/process-error-handler.ts",
      "core-idle-waker":
        "server/src/features/self-hosting/runtime/core-idle-waker.ts",
      workers: "server/src/runtime/background-workers/index.ts",
      "pdf-document-renderer":
        "server/src/features/background-workers/workers/pdf-document-renderer.ts",
      "provider-runtime":
        "server/services/railway/provider-runtime/src/server.ts",
      migrate: "server/scripts/database/migrate.mjs",
    },
    outdir: outDir,
    entryNames: "[name]",
    chunkNames: "chunks/[hash]",
    assetNames: "assets/[hash]",
    bundle: true,
    splitting: true,
    format: "esm",
    platform: "node",
    target: "node24",
    alias: {
      "@app/common": path.join(repoRoot, "common/src"),
    },
    packages: "external",
    tsconfig: path.join(repoRoot, "server/tsconfig.json"),
    minify: !debugBuild,
    sourcemap: false,
    legalComments: "none",
    treeShaking: true,
    logLevel: "info",
    plugins: [
      {
        name: "configure-worker-renderer-entrypoint",
        setup(buildContext) {
          buildContext.onLoad(
            {
              filter: /[\\/]runtime[\\/]background-workers[\\/]index\.ts$/,
            },
            async (args) => {
              const source = await readFile(args.path, "utf8");
              const configuration = [
                "import { fileURLToPath as memexRuntimeFileURLToPath } from 'node:url';",
                "process.env.MEMEX_PDF_RENDERER_ENTRY_PATH ??= memexRuntimeFileURLToPath(new URL('./pdf-document-renderer.js', import.meta.url));",
                "process.env.MEMEX_BACKEND_REPO_ROOT ??= process.cwd();",
              ].join("\n");
              return {
                contents: `${configuration}\n${source}`,
                loader: "ts",
                resolveDir: path.dirname(args.path),
              };
            },
          );
        },
      },
    ],
  });
}

export async function buildStaticServiceComponent(component, outDir) {
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  if (component === "auth") {
    const src = path.join(repoRoot, "server/services/railway/auth");
    for (const entry of await readdir(src, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const ok =
        entry.name === "package.json" ||
        (entry.name.endsWith(".mjs") && !entry.name.endsWith(".test.mjs")) ||
        entry.name.endsWith(".sql");
      if (ok)
        await copyFile(
          path.join(src, entry.name),
          path.join(outDir, entry.name),
        );
    }
    return;
  }
  if (component === "storageGateway") {
    const src = path.join(repoRoot, "server/services/railway/storage-gateway");
    for (const entry of await readdir(src, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const ok =
        entry.name === "package.json" ||
        (entry.name.endsWith(".mjs") && !entry.name.endsWith(".test.mjs"));
      if (ok)
        await copyFile(
          path.join(src, entry.name),
          path.join(outDir, entry.name),
        );
    }
    return;
  }
  if (component === "restGateway") {
    const src = path.join(repoRoot, "server/services/railway/rest-gateway");
    for (const name of ["Caddyfile", "start.sh"]) {
      if (existsSync(path.join(src, name))) {
        await copyFile(path.join(src, name), path.join(outDir, name));
      }
    }
    return;
  }
  if (component === "migrations") {
    const src = path.join(repoRoot, "server/database/migrations");
    for (const entry of await readdir(src, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith(".sql")) {
        await copyFile(
          path.join(src, entry.name),
          path.join(outDir, entry.name),
        );
      }
    }
    return;
  }
  throw new Error(`Unknown static component: ${component}`);
}

export async function buildStagingComponent(component, outDir, options = {}) {
  if (component === "web") return buildWebComponent(outDir);
  if (component === "runtime") return buildRuntimeComponent(outDir);
  if (component === "functions")
    return buildFunctionsComponent(outDir, options);
  return buildStaticServiceComponent(component, outDir);
}

async function main() {
  const { values } = parseArgs({
    args: process.argv.slice(process.argv[2] === "--" ? 3 : 2),
    options: {
      out: { type: "string" },
      components: { type: "string" },
      "function-slugs": { type: "string" },
      "cache-dir": { type: "string" },
      "print-hashes": { type: "boolean" },
      package: { type: "boolean" },
    },
  });

  const inputs = await computeStagingStateInputs({ repoRoot });
  if (values["print-hashes"]) {
    process.stdout.write(`${JSON.stringify(inputs, null, 2)}\n`);
    return;
  }

  const requested = values.components
    ? values.components
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : [...COMPONENT_NAMES];
  for (const name of requested) {
    if (!COMPONENT_NAMES.includes(name)) {
      throw new Error(
        `Unknown component "${name}". Valid: ${COMPONENT_NAMES.join(", ")}`,
      );
    }
  }
  const onlySlugs = values["function-slugs"]
    ? values["function-slugs"]
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : null;
  const outRoot = path.resolve(
    values.out || path.join(repoRoot, ".cache/staging-artifact"),
  );
  const cacheRoot = values["cache-dir"]
    ? path.resolve(values["cache-dir"])
    : null;

  await mkdir(outRoot, { recursive: true });
  const artifactMap = new Map();

  const cacheDirFor = (component) =>
    cacheRoot && !(component === "functions" && onlySlugs)
      ? path.join(
          cacheRoot,
          `${component}-${inputs.componentHashes[component]}`,
        )
      : null;

  const isCached = (component) => {
    const dir = cacheDirFor(component);
    return Boolean(dir && existsSync(path.join(dir, ".complete")));
  };

  async function saveToCache(cacheDir, targetDir) {
    if (!cacheDir) return;
    const tmpCache = `${cacheDir}.tmp-${process.pid}`;
    await rm(tmpCache, { recursive: true, force: true });
    await mkdir(tmpCache, { recursive: true });
    await execFileAsync("cp", [
      "-a",
      targetDir,
      path.join(tmpCache, "payload"),
    ]);
    await writeFile(
      path.join(tmpCache, ".complete"),
      `${new Date().toISOString()}\n`,
    );
    await rm(cacheDir, { recursive: true, force: true });
    await rename(tmpCache, cacheDir);
  }

  async function packageComponent(component, targetDir, componentHash) {
    if (!values.package) return;
    const tarName = `${component}.tar.gz`;
    const tarPath = path.join(outRoot, tarName);
    await execFileAsync("tar", ["-czf", tarPath, "-C", targetDir, "."], {
      env: { ...process.env, COPYFILE_DISABLE: "1" },
    });
    artifactMap.set(component, {
      file: tarName,
      sha256: await hashFile(tarPath),
      bytes: (await stat(tarPath)).size,
      hash: componentHash,
    });
    await rm(targetDir, { recursive: true, force: true });
  }

  async function processComponent(component) {
    const componentHash = inputs.componentHashes[component];
    const targetDir = path.join(outRoot, component);
    const cacheDir = cacheDirFor(component);

    if (cacheDir && existsSync(path.join(cacheDir, ".complete"))) {
      process.stdout.write(
        `[staging-build] ${component}: reusing cached ${componentHash.slice(0, 12)}\n`,
      );
      await rm(targetDir, { recursive: true, force: true });
      await execFileAsync("cp", [
        "-a",
        path.join(cacheDir, "payload"),
        targetDir,
      ]);
    } else {
      const started = Date.now();
      process.stdout.write(
        `[staging-build] ${component}: building (${componentHash.slice(0, 12)})...\n`,
      );
      await buildStagingComponent(
        component,
        targetDir,
        component === "functions" ? { onlySlugs } : {},
      );
      process.stdout.write(
        `[staging-build] ${component}: built in ${((Date.now() - started) / 1000).toFixed(1)}s\n`,
      );
      await saveToCache(cacheDir, targetDir);
    }

    await packageComponent(component, targetDir, componentHash);
  }

  const webNeedsBuild = requested.includes("web") && !isCached("web");
  const others = requested.filter((component) => component !== "web");

  if (webNeedsBuild && others.length > 0) {
    const webHash = inputs.componentHashes.web;
    const webTargetDir = path.join(outRoot, "web");
    const webCacheDir = cacheDirFor("web");
    const webStarted = Date.now();
    process.stdout.write(
      `[staging-build] web: building (${webHash.slice(0, 12)})...\n`,
    );
    // Fork the web build before starting other components so its subprocess
    // keeps running while functions compiles in a synchronous subprocess.
    await prepareWebOutDir(webTargetDir);
    const webBuildPromise = spawnWebBuild(webTargetDir);
    const settled = await Promise.allSettled([
      (async () => {
        await webBuildPromise;
        process.stdout.write(
          `[staging-build] web: built in ${((Date.now() - webStarted) / 1000).toFixed(1)}s\n`,
        );
        await saveToCache(webCacheDir, webTargetDir);
        await packageComponent("web", webTargetDir, webHash);
      })(),
      (async () => {
        for (const component of others) {
          await processComponent(component);
        }
      })(),
    ]);
    const failure = settled.find((item) => item.status === "rejected");
    if (failure) throw failure.reason;
  } else {
    for (const component of requested) {
      await processComponent(component);
    }
  }

  const artifacts = Object.fromEntries(
    requested
      .filter((component) => artifactMap.has(component))
      .map((component) => [component, artifactMap.get(component)]),
  );

  const manifest = {
    schemaVersion: STAGING_ARTIFACT_SCHEMA_VERSION,
    builtAt: new Date().toISOString(),
    headSha: inputs.headSha,
    revision: inputs.revision,
    infraHash: inputs.infraHash,
    functionsSharedHash: inputs.functionsSharedHash,
    functionSlugHashes: inputs.functionSlugHashes,
    componentHashes: inputs.componentHashes,
    components: requested,
    packaged: Boolean(values.package),
    ...(values.package ? { artifacts } : {}),
  };
  await writeFile(
    path.join(outRoot, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  process.stdout.write(
    `[staging-build] Wrote staging artifact manifest to ${path.relative(repoRoot, outRoot)}\n`,
  );
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await main();
}
