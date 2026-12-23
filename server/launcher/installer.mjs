import { Effect } from "effect";
import { io, guarded, pathExists } from "./io.mjs";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { existsSync } from "node:fs";
import {
  chmod,
  lstat,
  mkdir,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import zlib from "node:zlib";
import {
  detectPlatform,
  listManifestPrograms,
  loadManifest,
  programInstallDir,
  resolveProgramEntry,
} from "./manifest.mjs";

const RECEIPT_FILENAME = ".installed.json";

const readReceipt = Effect.fnUntraced(function* (installDir) {
  try {
    return JSON.parse(
      yield* guarded(
        io(() => readFile(path.join(installDir, RECEIPT_FILENAME), "utf8")),
      ),
    );
  } catch {
    return null;
  }
});

export const isProgramInstalled = Effect.fnUntraced(
  function* (cacheDir, entry) {
    const installDir = programInstallDir(cacheDir, entry);
    const receipt = yield* readReceipt(installDir);
    if (!receipt || receipt.sha256 !== entry.sha256) return false;
    for (const relPath of Object.values(entry.binaries)) {
      if (!(yield* pathExists(path.join(installDir, relPath)))) return false;
    }
    return true;
  },
);

const downloadAndVerify = Effect.fnUntraced(
  function* (url, expectedSha256, destinationFile, log) {
    yield* io(() => mkdir(path.dirname(destinationFile), { recursive: true }));
    const response = yield* io((signal) =>
      fetch(url, {
        redirect: "follow",
        signal: AbortSignal.any([signal, AbortSignal.timeout(300_000)]),
      }),
    );
    if (!response.ok || !response.body) {
      return yield* Effect.fail(
        new Error(`Download failed (${response.status}) for ${url}`),
      );
    }
    const contentLength = Number(response.headers.get("content-length") || 0);
    const hash = createHash("sha256");
    let bytes = 0;
    let lastReportAt = Date.now();

    yield* io((signal) =>
      pipeline(
        Readable.fromWeb(response.body),
        new Transform({
          transform(chunk, _encoding, callback) {
            hash.update(chunk);
            bytes += chunk.length;
            const now = Date.now();
            if (now - lastReportAt >= 3_000) {
              const mb = (bytes / (1024 * 1024)).toFixed(1);
              const total = contentLength
                ? ` / ${(contentLength / (1024 * 1024)).toFixed(1)} MiB`
                : "";
              log(`  downloaded ${mb} MiB${total}...`);
              lastReportAt = now;
            }
            callback(null, chunk);
          },
        }),
        createWriteStream(destinationFile, { flags: "wx", mode: 0o600 }),
        { signal },
      ),
    );

    const actualSha256 = hash.digest("hex");
    if (actualSha256 !== expectedSha256) {
      return yield* Effect.fail(
        new Error(
          `SHA-256 mismatch for ${url}: expected ${expectedSha256}, got ${actualSha256}`,
        ),
      );
    }
    return bytes;
  },
);

function runCommand(
  command,
  args,
  { stdinStream = null, cwd, env, inherit = false } = {},
) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: inherit
        ? "inherit"
        : [stdinStream ? "pipe" : "ignore", "pipe", "pipe"],
    });
    let stderr = "";
    if (!inherit && child.stderr) {
      child.stderr.on("data", (chunk) => {
        stderr += chunk;
      });
    }
    child.on("error", reject);
    const closePromise = new Promise((resolveClose, rejectClose) => {
      child.on("close", (code) => {
        if (code === 0) resolveClose();
        else
          rejectClose(
            new Error(
              `${command} ${args.join(" ")} exited with ${code}${stderr.trim() ? `: ${stderr.trim()}` : ""}`,
            ),
          );
      });
    });
    if (stdinStream && child.stdin) {
      // tar can stop reading at the end marker of the archive, before the
      // padding after it. Its exit code then tells whether the unpack worked.
      // The write or shutdown of the closed pipe fails with EPIPE, and on
      // macOS also with ECANCELED or ENOTCONN.
      const written = pipeline(stdinStream, child.stdin).catch((error) => {
        if (
          !["write", "shutdown"].includes(error.syscall) &&
          error.code !== "ERR_STREAM_PREMATURE_CLOSE"
        ) {
          throw error;
        }
      });
      Promise.all([written, closePromise]).then(() => resolve(), reject);
    } else {
      closePromise.then(resolve, reject);
    }
  });
}

export const unpackArchiveEffect = Effect.fnUntraced(
  function* (archivePath, entry, stagingDir) {
    yield* io(() => mkdir(stagingDir, { recursive: true }));
    const stripArgs =
      entry.stripComponents > 0
        ? [`--strip-components=${entry.stripComponents}`]
        : [];

    if (entry.format === "tar.zst") {
      if (typeof zlib.createZstdDecompress !== "function") {
        return yield* Effect.fail(
          new Error(
            "Node zstd decompression (zlib.createZstdDecompress) is unavailable in this Node runtime; use Node >= 22.15 or Node 24.",
          ),
        );
      }
      const decompressed = createReadStream(archivePath).pipe(
        zlib.createZstdDecompress(),
      );
      yield* io(() =>
        runCommand("tar", ["-xf", "-", ...stripArgs, "-C", stagingDir], {
          stdinStream: decompressed,
        }),
      );
    } else if (entry.format === "tar.gz") {
      const decompressed = createReadStream(archivePath).pipe(
        zlib.createGunzip(),
      );
      yield* io(() =>
        runCommand("tar", ["-xf", "-", ...stripArgs, "-C", stagingDir], {
          stdinStream: decompressed,
        }),
      );
    } else if (entry.format === "tar.xz") {
      // Node built-in zlib does not include liblzma; system tar -xJf works
      // natively on macOS (bsdtar/liblzma) and Linux (GNU tar + xz).
      yield* io(() =>
        runCommand("tar", [
          "-xJf",
          archivePath,
          ...stripArgs,
          "-C",
          stagingDir,
        ]),
      );
    } else if (entry.format === "gz") {
      const targetFile = path.join(
        stagingDir,
        entry.binaryFilename ?? entry.name,
      );
      yield* io(() =>
        pipeline(
          createReadStream(archivePath),
          zlib.createGunzip(),
          createWriteStream(targetFile, { mode: 0o755 }),
        ),
      );
      yield* io(() => chmod(targetFile, 0o755));
    } else if (entry.format === "raw") {
      const targetFile = path.join(
        stagingDir,
        entry.binaryFilename ?? entry.name,
      );
      yield* io(() => rename(archivePath, targetFile));
      yield* io(() => chmod(targetFile, 0o755));
    } else {
      return yield* Effect.fail(
        new Error(`Unsupported archive format "${entry.format}"`),
      );
    }
  },
);
export function unpackArchive(archivePath, entry, stagingDir) {
  return Effect.runPromise(unpackArchiveEffect(archivePath, entry, stagingDir));
}

const installProgram = Effect.fnUntraced(function* ({
  cacheDir,
  programName,
  platform = detectPlatform(),
  force = false,
  log = (line) => process.stdout.write(`[launcher] ${line}\n`),
}) {
  const manifest = yield* loadManifest();
  const entry = resolveProgramEntry(manifest, programName, platform);
  const installDir = programInstallDir(cacheDir, entry);

  if (!force && (yield* isProgramInstalled(cacheDir, entry))) {
    log(
      `${entry.name} ${entry.version} (${entry.platform}) already installed at ${installDir}`,
    );
    return { entry, installDir, cached: true };
  }

  const workDir = path.join(
    cacheDir,
    ".tmp",
    `${entry.name}-${entry.version}-${randomUUID()}`,
  );
  const archivePath = path.join(workDir, `download.${entry.format}`);
  const stagingDir = path.join(workDir, "unpacked");

  return yield* Effect.ensuring(
    Effect.gen(function* () {
      yield* io(() => mkdir(workDir, { recursive: true }));
      log(`Downloading ${entry.name} ${entry.version} (${entry.platform})...`);
      const bytes = yield* downloadAndVerify(
        entry.url,
        entry.sha256,
        archivePath,
        log,
      );
      log(
        `Verified SHA-256 for ${entry.name} (${(bytes / (1024 * 1024)).toFixed(1)} MiB). Unpacking (${entry.format})...`,
      );
      yield* unpackArchiveEffect(archivePath, entry, stagingDir);

      for (const [binName, relPath] of Object.entries(entry.binaries)) {
        const fullPath = path.join(stagingDir, relPath);
        if (!(yield* pathExists(fullPath))) {
          return yield* Effect.fail(
            new Error(
              `Expected binary "${binName}" at ${relPath} was not found after unpacking ${entry.name}`,
            ),
          );
        }
      }

      yield* io(() =>
        writeFile(
          path.join(stagingDir, RECEIPT_FILENAME),
          `${JSON.stringify(
            {
              name: entry.name,
              version: entry.version,
              platform: entry.platform,
              sha256: entry.sha256,
              url: entry.url,
              installedAt: new Date().toISOString(),
            },
            null,
            2,
          )}\n`,
          { mode: 0o644 },
        ),
      );

      yield* io(() => mkdir(path.dirname(installDir), { recursive: true }));
      yield* io(() => rm(installDir, { recursive: true, force: true }));
      yield* io(() => rename(stagingDir, installDir));
      log(`Installed ${entry.name} ${entry.version} -> ${installDir}`);
      return { entry, installDir, cached: false };
    }),
    io(() => rm(workDir, { recursive: true, force: true }).catch(() => {})),
  );
});

export const installProgramsEffect = Effect.fnUntraced(function* ({
  cacheDir,
  targets = ["all"],
  platform = detectPlatform(),
  force = false,
  includeOptional = true,
  log = (line) => process.stdout.write(`[launcher] ${line}\n`),
}) {
  const manifest = yield* loadManifest();
  const resolvedTargets =
    targets.length === 0 || targets.includes("all")
      ? listManifestPrograms(manifest, { includeOptional })
      : targets;
  const results = [];
  for (const programName of resolvedTargets) {
    results.push(
      yield* installProgram({
        cacheDir,
        programName,
        platform,
        force,
        log,
      }),
    );
  }
  return results;
});
export function installPrograms(options) {
  return Effect.runPromise(installProgramsEffect(options));
}

const PINNED_PNPM_VERSION = "12.26.0";

const SELF_HOSTED_NODE_DEPENDENCY_PACKAGES = [
  {
    name: "runtime-dependencies",
    relDir: "client/touchpoints/self-hosting/runtime-dependencies",
    linkRootNodeModules: true,
  },
  {
    name: "auth",
    relDir: "server/services/railway/auth",
    linkRootNodeModules: false,
  },
  {
    name: "storage-gateway",
    relDir: "server/services/railway/storage-gateway",
    linkRootNodeModules: false,
  },
];

const NODE_DEPS_RECEIPT_FILENAME = ".memex-node-deps.json";

function findExecutableOnPath(name, extraDirs = []) {
  const searchDirs = [
    ...extraDirs.filter(Boolean),
    ...(process.env.PATH ?? "").split(path.delimiter).filter(Boolean),
  ];
  for (const dir of searchDirs) {
    const candidate = path.join(dir, name);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function resolvePnpmInvoker(nodeBin = process.execPath) {
  const nodeDir = path.dirname(nodeBin);
  const pnpmBin = findExecutableOnPath("pnpm", [nodeDir]);
  if (pnpmBin) {
    return {
      command: pnpmBin,
      prefixArgs: [],
      strategy: "pnpm",
    };
  }
  const corepackBin = findExecutableOnPath("corepack", [nodeDir]);
  if (corepackBin) {
    return {
      command: corepackBin,
      prefixArgs: [`pnpm@${PINNED_PNPM_VERSION}`],
      strategy: "corepack",
    };
  }
  const npmBin = findExecutableOnPath("npm", [nodeDir]);
  if (npmBin) {
    return {
      command: npmBin,
      prefixArgs: ["exec", "--yes", "--", `pnpm@${PINNED_PNPM_VERSION}`],
      strategy: "npm-exec",
    };
  }
  throw new Error(
    "Could not locate pnpm, corepack, or npm alongside Node 24 to install production dependencies from pnpm-lock.yaml.",
  );
}

const computeNodeDepsFingerprint = Effect.fnUntraced(
  function* (pkgDir, nodeBin) {
    const hash = createHash("sha256");
    hash.update(`${process.platform}:${process.arch}:${nodeBin}\n`);
    hash.update(yield* io(() => readFile(path.join(pkgDir, "package.json"))));
    hash.update(yield* io(() => readFile(path.join(pkgDir, "pnpm-lock.yaml"))));
    return hash.digest("hex");
  },
);

const ensureRootNodeModulesLink = Effect.fnUntraced(
  function* (repoRoot, runtimeNodeModulesDir, log) {
    const rootNodeModules = path.join(repoRoot, "node_modules");
    try {
      const stats = yield* guarded(io(() => lstat(rootNodeModules)));
      if (stats.isSymbolicLink()) {
        yield* guarded(io(() => rm(rootNodeModules, { force: true })));
      } else {
        // Preserve real monorepo node_modules directories untouched.
        return;
      }
    } catch (error) {
      if (!error || typeof error !== "object" || error.code !== "ENOENT") {
        return yield* Effect.fail(error);
      }
    }
    const relativeTarget = path.relative(repoRoot, runtimeNodeModulesDir);
    yield* io(() => symlink(relativeTarget, rootNodeModules, "dir"));
    log(`Linked ${rootNodeModules} -> ${relativeTarget}`);
  },
);

export const installSelfHostedNodeDependencies = Effect.fnUntraced(function* ({
  repoRoot,
  nodeBin = process.execPath,
  force = false,
  log = (line) => process.stdout.write(`[launcher] ${line}\n`),
}) {
  const invoker = resolvePnpmInvoker(nodeBin);
  const nodeDir = path.dirname(nodeBin);
  const env = {
    ...process.env,
    PATH: `${nodeDir}${path.delimiter}${process.env.PATH ?? ""}`,
    COREPACK_ENABLE_DOWNLOAD_PROMPT: "0",
    CI: "true",
    NODE_ENV: "production",
  };
  const results = [];

  for (const pkg of SELF_HOSTED_NODE_DEPENDENCY_PACKAGES) {
    const pkgDir = path.join(repoRoot, pkg.relDir);
    const pkgJsonPath = path.join(pkgDir, "package.json");
    const lockfilePath = path.join(pkgDir, "pnpm-lock.yaml");
    if (!existsSync(pkgJsonPath) || !existsSync(lockfilePath)) {
      log(
        `Skipping Node dependencies for ${pkg.name}: package.json or pnpm-lock.yaml not found in ${pkgDir}.`,
      );
      continue;
    }

    const nodeModulesDir = path.join(pkgDir, "node_modules");
    const receiptPath = path.join(nodeModulesDir, NODE_DEPS_RECEIPT_FILENAME);
    const fingerprint = yield* computeNodeDepsFingerprint(pkgDir, nodeBin);
    if (!force && existsSync(receiptPath)) {
      try {
        const receipt = JSON.parse(
          yield* guarded(io(() => readFile(receiptPath, "utf8"))),
        );
        if (receipt?.fingerprint === fingerprint) {
          log(
            `Node production dependencies for ${pkg.name} already up to date (${pkg.relDir}).`,
          );
          if (pkg.linkRootNodeModules) {
            yield* guarded(
              ensureRootNodeModulesLink(repoRoot, nodeModulesDir, log),
            );
          }
          results.push({ name: pkg.name, dir: pkgDir, cached: true });
          continue;
        }
      } catch {
        // Reinstall below if receipt is unreadable.
      }
    }

    log(
      `Installing frozen production Node dependencies for ${pkg.name} via ${invoker.strategy} (${pkg.relDir})...`,
    );
    // Each package has its own pnpm-workspace.yaml (allowBuilds,
    // minimumReleaseAge), so pnpm takes it as the workspace root;
    // --ignore-workspace would skip those settings and fail the install.
    yield* io(() =>
      runCommand(
        invoker.command,
        [...invoker.prefixArgs, "install", "--frozen-lockfile", "--prod"],
        {
          cwd: pkgDir,
          env,
          inherit: true,
        },
      ),
    );
    yield* io(() => mkdir(nodeModulesDir, { recursive: true }));
    yield* io(() =>
      writeFile(
        receiptPath,
        `${JSON.stringify(
          {
            name: pkg.name,
            fingerprint,
            strategy: invoker.strategy,
            installedAt: new Date().toISOString(),
          },
          null,
          2,
        )}\n`,
        { mode: 0o644 },
      ),
    );
    if (pkg.linkRootNodeModules) {
      yield* ensureRootNodeModulesLink(repoRoot, nodeModulesDir, log);
    }
    results.push({ name: pkg.name, dir: pkgDir, cached: false });
  }

  return results;
});
