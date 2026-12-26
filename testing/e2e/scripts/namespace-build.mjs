// Build and part logic of the E2E backend namespaces (backend-namespace.mjs):
// the shared build under .cache/e2e/_build, and the copies of its parts into a
// namespace.

import { execFile, spawn } from "node:child_process";
import { existsSync, lstatSync } from "node:fs";
import {
  cp,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { buildInputHash, buildParts } from "./build-inputs.ts";
import { processAlive, tryFolderLock, withFolderLock } from "./folder-lock.mjs";
import { primaryCheckoutBuildCache } from "./primary-checkout.mjs";

const execFileAsync = promisify(execFile);
export const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
export const e2eRoot = path.join(repoRoot, ".cache/e2e");
const buildRoot = path.join(e2eRoot, "_build");
const buildLock = path.join(e2eRoot, "_build.lock");
// Each finished build of a part lands in its own folder under parts/ and is
// never changed afterwards; state.json names the current folder of each part.
// Namespaces copy from those folders without taking the build lock.
const partsRoot = path.join(buildRoot, "parts");
const buildStateFile = path.join(buildRoot, "state.json");
// Raise when the build commands or the folder layout change, so every part
// rebuilds once.
const buildSchemaVersion = 1;
export const partNames = Object.keys(buildParts);
// Services that run the runtime bundles. Postgres, Qdrant, Realtime, REST,
// object storage and the gateway do not, and keep running on a refresh.
const runtimeServices = ["core", "workers", "provider-runtime"];
export const launcherCli = path.join(repoRoot, "server/launcher/cli.mjs");

export function log(line) {
  process.stdout.write(`[e2e-ns] ${line}\n`);
}

export function runInherit(command, args, options = {}) {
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

function withBuildLock(fn) {
  return withFolderLock(buildLock, fn, {
    interval: 3_000,
    onWait: () => log("Waiting for another E2E build to finish..."),
  });
}

export async function readBuildState(file = buildStateFile) {
  if (!existsSync(file)) return { parts: {} };
  const state = JSON.parse(await readFile(file, "utf8"));
  return { ...state, parts: state.parts ?? {} };
}

async function writeJsonAtomic(file, value) {
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 4)}\n`);
  await rename(temporary, file);
}

function partDirectory(entry) {
  return entry ? path.join(partsRoot, entry.dir) : null;
}

function partPresent(entry) {
  return Boolean(entry) && existsSync(partDirectory(entry));
}

export function buildComplete(state, names = partNames) {
  return names.every((name) => partPresent(state.parts[name]));
}

export function buildIdOf(state) {
  return partNames.map((name) => state.parts[name]?.dir ?? "-").join(" ");
}

// Hashes what a part's build reads (build-inputs.ts).
export function partInputHash(name) {
  const part = buildParts[name];
  return buildInputHash({
    repoRoot,
    prefix: `schema ${buildSchemaVersion}\0node ${process.version}\0`,
    paths: part.paths,
    ignoredFiles: part.ignoredFiles,
    envNames: part.envNames,
    envPrefixes: part.envPrefixes,
  });
}

async function runPartBuild(name, outDir) {
  if (name === "runtime") {
    await runInherit(
      process.execPath,
      [
        "scripts/build-tools/build-self-hosted-runtime.mjs",
        "--development",
        "--functions",
      ],
      {
        env: {
          ...process.env,
          MEMEX_SELF_HOSTED_RUNTIME_OUT_DIR: outDir,
        },
      },
    );
    return;
  }
  await runInherit("pnpm", ["run", "build:self-hosted:web"], {
    env: {
      ...process.env,
      MEMEX_WEB_OUT_DIR: outDir,
      // Test builds never report to Memex's real Sentry.
      MEMEX_DISABLE_SENTRY: "1",
    },
  });
}

// Points _build/<part> at the current folder (one atomic rename), for anyone
// who reads the old layout.
async function linkCurrentPart(name, entry) {
  const link = path.join(buildRoot, name);
  const temporary = `${link}.${process.pid}.link`;
  await rm(temporary, { force: true });
  await symlink(partDirectory(entry), temporary);
  await rename(temporary, link);
}

// Before parts/ existed, _build/runtime and _build/web were plain folders.
// They move into parts/ unchanged (no input hash, so the next build rebuilds).
async function adoptLegacyBuild() {
  await mkdir(partsRoot, { recursive: true });
  if (existsSync(buildStateFile)) return;
  const state = { parts: {} };
  for (const name of partNames) {
    const legacy = path.join(buildRoot, name);
    if (!existsSync(legacy) || lstatSync(legacy).isSymbolicLink()) continue;
    const entry = { dir: `${name}-legacy`, hash: null, startedAt: 0 };
    await rename(legacy, partDirectory(entry));
    await linkCurrentPart(name, entry);
    state.parts[name] = entry;
  }
  await writeJsonAtomic(buildStateFile, state);
}

// Keeps the current folder and the two before it of each part (a namespace
// copying an older one takes well under a second), plus unfinished builds of
// live processes. `keepOld` 0 keeps only the current folder: CI saves the
// build as a cache, which would grow with each old folder.
export async function pruneParts({ state, keepOld, root = partsRoot }) {
  const entries = await readdir(root);
  for (const name of partNames) {
    const finished = entries
      .filter((entry) => entry.startsWith(`${name}-`))
      .filter((entry) => !entry.includes(".building-"))
      .filter((entry) => entry !== state.parts[name]?.dir)
      .sort();
    for (const entry of finished.slice(
      0,
      Math.max(0, finished.length - keepOld),
    )) {
      await rm(path.join(root, entry), {
        recursive: true,
        force: true,
      });
    }
  }
  for (const entry of entries) {
    const pid = Number(entry.match(/\.building-(\d+)$/)?.[1] ?? 0);
    if (pid && !processAlive(pid)) {
      await rm(path.join(root, entry), {
        recursive: true,
        force: true,
      });
    }
  }
}

// Names the parts to build: those that `force` names (unless a build of them
// started after `requestedAt`, because callers that wait for the lock share the
// build that ran before them), and those that are missing or built from other
// inputs than `hashes`.
export function staleParts({
  state,
  hashes,
  force,
  requestedAt,
  present,
  names = partNames,
}) {
  return names.filter((name) => {
    const current = state.parts[name];
    if (force[name]) {
      return !(present[name] && current.startedAt >= requestedAt);
    }
    return !(present[name] && current.hash === hashes[name]);
  });
}

async function reusePrimaryPart(primary, name, hash, staging) {
  try {
    const state = await readBuildState(path.join(primary, "state.json"));
    const part = state.parts[name];
    if (
      part?.hash !== hash ||
      !part.dir.startsWith(`${name}-`) ||
      part.dir.includes(".building-") ||
      path.basename(part.dir) !== part.dir
    )
      return false;
    const source = path.join(primary, "parts", part.dir);
    if (!lstatSync(source).isDirectory()) return false;
    await cloneDirectory(source, staging);
    // Check the copy in case the primary pruned the part during the clone.
    const present = (file) => {
      const info = lstatSync(path.join(staging, file));
      return info.isFile() && info.size > 0;
    };
    if (name === "web") {
      const index = await readFile(path.join(staging, "index.html"), "utf8");
      const script = index.match(/src=["']\/(assets\/[\w.-]+\.js)["']/)?.[1];
      return Boolean(script && present(script) && present("runtime-config.js"));
    }
    const manifest = JSON.parse(
      await readFile(path.join(staging, "functions/manifest.json"), "utf8"),
    );
    return (
      Array.isArray(manifest.functions) &&
      [
        "runtime/server.js",
        "runtime/workers.js",
        "runtime/provider-runtime.js",
        "functions/server.mjs",
        "auth/server.mjs",
      ].every(present)
    );
  } catch {
    // A missing, unreadable or damaged primary cache is a cache miss.
    return false;
  }
}

export async function stagePart({
  name,
  hash,
  staging,
  primary,
  buildLocally,
  slots = path.join(os.tmpdir(), "memex-e2e-build-slots"),
}) {
  const limit = Number(process.env.MEMEX_E2E_BUILD_CONCURRENCY);
  const count = Number.isSafeInteger(limit) && limit > 0 ? limit : 2;
  const reuse = () => primary && reusePrimaryPart(primary, name, hash, staging);
  if (await reuse()) return true;
  let waited = false;
  for (;;) {
    for (let i = 0; i < count; i++) {
      const lock = await tryFolderLock(path.join(slots, String(i)));
      if (!lock) continue;
      try {
        if (waited && (await reuse())) return true;
        await rm(staging, { recursive: true, force: true });
        await buildLocally();
        return false;
      } finally {
        await lock.release();
      }
    }
    if (!waited) log(`${name}: waiting for an E2E build slot...`);
    waited = true;
    await sleep(500);
  }
}

// Runs every stale part concurrently while serializing state commits so
// concurrent completions never race on state.json. Waits for every started
// build to settle before rethrowing so no child writes after the lock drops.
async function runStalePartBuilds({ parts, runPart, commitPart }) {
  let commitQueue = Promise.resolve();
  const serializeCommit = (name, result) => {
    const next = commitQueue.then(() => commitPart(name, result));
    commitQueue = next.catch(() => {});
    return next;
  };
  const settled = await Promise.allSettled(
    parts.map(async (name) => {
      const result = await runPart(name);
      await serializeCommit(name, result);
    }),
  );
  const firstFailure = settled.find((item) => item.status === "rejected");
  if (firstFailure) throw firstFailure.reason;
}

// Builds the parts of `names` whose inputs changed (or that `force` names).
export async function build({
  force = {},
  noOldParts = false,
  names = partNames,
} = {}) {
  const requestedAt = Date.now();
  return withBuildLock(async () => {
    await adoptLegacyBuild();
    let state = await readBuildState();
    const started = Date.now();
    const hashes = {};
    const hashMs = {};
    await Promise.all(
      names.map(async (name) => {
        const hashStarted = Date.now();
        hashes[name] = await partInputHash(name);
        hashMs[name] = Date.now() - hashStarted;
      }),
    );
    const stale = staleParts({
      state,
      hashes,
      force,
      requestedAt,
      present: Object.fromEntries(
        names.map((name) => [name, partPresent(state.parts[name])]),
      ),
      names,
    });
    const initialParts = { ...state.parts };
    for (const name of names) {
      if (stale.includes(name)) continue;
      const current = initialParts[name];
      log(
        force[name]
          ? `${name}: using ${current.dir}, built after this request`
          : `${name}: unchanged (${current.dir}, hash ${hashMs[name]} ms)`,
      );
    }
    const primary = stale.length ? primaryCheckoutBuildCache(repoRoot) : null;
    await runStalePartBuilds({
      parts: stale,
      runPart: async (name) => {
        const current = initialParts[name];
        const partStarted = Date.now();
        const stamp = new Date(partStarted).toISOString().replace(/[-:.]/g, "");
        const entry = {
          dir: `${name}-${stamp}-${process.pid}`,
          hash: hashes[name],
          startedAt: partStarted,
        };
        const staging = path.join(
          partsRoot,
          `${entry.dir}.building-${process.pid}`,
        );
        const reused = await stagePart({
          name,
          hash: entry.hash,
          staging,
          primary: force[name] ? null : primary,
          buildLocally: () => {
            log(
              `${name}: building the ${buildParts[name].title} (${force[name] ? "forced" : current ? "inputs changed" : "no build yet"}) ...`,
            );
            return runPartBuild(name, staging);
          },
        });
        await rename(staging, partDirectory(entry));
        // A copy must not satisfy a concurrent request for a forced rebuild.
        if (reused) entry.startedAt = 0;
        entry.finishedAt = Date.now();
        return { entry, partStarted, reused };
      },
      commitPart: async (name, { entry, partStarted, reused }) => {
        state = await readBuildState();
        state.parts[name] = entry;
        state.buildId = buildIdOf(state);
        await writeJsonAtomic(buildStateFile, state);
        await linkCurrentPart(name, entry);
        await writeFile(path.join(buildRoot, "build-id"), `${state.buildId}\n`);
        log(
          reused
            ? `Reused ${name} build from primary checkout (${entry.hash})`
            : `${name}: built ${entry.dir} in ${Math.round((entry.finishedAt - partStarted) / 1000)} s`,
        );
      },
    });
    await pruneParts({ state, keepOld: noOldParts ? 0 : 2 });
    log(
      `Build ${buildIdOf(state)} ready in ${((Date.now() - started) / 1000).toFixed(1)} s`,
    );
    return state;
  });
}

/** The parts that a stack uses. Without the web app, it serves only its API. */
export const usedParts = (flags) =>
  partNames.filter((name) => name !== "web" || !flags["no-web"]);

export function forcedParts(flags) {
  return {
    runtime: Boolean(flags.rebuild || flags.server),
    web: Boolean(flags.rebuild || flags.web),
  };
}

export async function cloneDirectory(from, to) {
  await rm(to, { recursive: true, force: true });
  await mkdir(path.dirname(to), { recursive: true });
  // APFS clones cost no disk space and take well under a second.
  if (process.platform === "darwin") {
    try {
      await execFileAsync("cp", ["-c", "-R", from, to]);
      return;
    } catch {
      await rm(to, { recursive: true, force: true });
    }
  }
  await cp(from, to, { recursive: true, verbatimSymlinks: true });
}

// Replaces <to> by <next> with two renames, so a running web server never
// reads a half-copied folder.
async function swapDirectory(next, to) {
  const old = `${to}.old-${process.pid}`;
  await rm(old, { recursive: true, force: true });
  if (existsSync(to)) await rename(to, old);
  await rename(next, to);
  await rm(old, { recursive: true, force: true });
}

// Copies the parts the namespace does not have yet (all with `force`). Web
// files are read per request, so a new web part needs no restart. A new
// runtime part restarts only the services that run it, and only if they run.
export async function copyParts({
  home,
  cacheDir,
  have,
  state,
  force,
  names = partNames,
}) {
  const changed = names.filter(
    (name) =>
      force ||
      have?.[name] !== state.parts[name].dir ||
      !existsSync(path.join(home, name)),
  );
  const parts = Object.fromEntries(
    names.map((name) => [name, state.parts[name].dir]),
  );
  if (changed.length === 0) {
    log(`${path.relative(repoRoot, home)} already has ${buildIdOf(state)}`);
    return { parts, changed, restarted: [] };
  }
  const started = Date.now();
  const staged = {};
  for (const name of changed) {
    staged[name] = `${path.join(home, name)}.next-${process.pid}`;
    await cloneDirectory(partDirectory(state.parts[name]), staged[name]);
  }
  if (staged.web) {
    await swapDirectory(staged.web, path.join(home, "web"));
    log(`web: copied ${parts.web} (no restart needed)`);
  }
  let restarted = [];
  if (staged.runtime) {
    const status = await launcherStatusJson(home, cacheDir).catch(() => []);
    restarted = status
      .filter(
        (service) =>
          runtimeServices.includes(service.name) && service.state !== "stopped",
      )
      .map((service) => service.name);
    const launcherArgs = ["--home", home, "--cache-dir", cacheDir];
    if (restarted.length > 0) {
      await runInherit(
        process.execPath,
        [launcherCli, "stop", ...restarted, ...launcherArgs],
        { env: launcherEnv() },
      );
    }
    await swapDirectory(staged.runtime, path.join(home, "runtime"));
    if (restarted.length > 0) {
      await runInherit(
        process.execPath,
        [launcherCli, "start", ...restarted, ...launcherArgs],
        { env: launcherEnv() },
      );
    }
    log(
      `runtime: copied ${parts.runtime}${restarted.length > 0 ? `, restarted ${restarted.join(", ")}` : ""}`,
    );
  }
  log(
    `Copied ${changed.join(" + ")} into ${path.relative(repoRoot, home)} in ${((Date.now() - started) / 1000).toFixed(1)} s`,
  );
  return { parts, changed, restarted };
}

export function launcherEnv() {
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    if (
      name.startsWith("MEMEX_LAUNCHER_") ||
      name === "MEMEX_ENV_FILE" ||
      name === "MEMEX_RUNTIME_ROOT"
    ) {
      delete env[name];
    }
  }
  // A test stack holds a few dozen pages. By default Qdrant makes a segment for
  // each CPU core, reserves files in each one, fills a 32 MB write log and
  // rewrites the vectors for an index at 10 MB, about what the seeded data has.
  env.QDRANT__STORAGE__OPTIMIZERS__DEFAULT_SEGMENT_NUMBER = "1";
  env.QDRANT__STORAGE__OPTIMIZERS__INDEXING_THRESHOLD_KB = "100000";
  env.QDRANT__STORAGE__WAL__WAL_CAPACITY_MB = "4";
  // The access log repeats all headers of each request and grows to 100 MB.
  env.MEMEX_GATEWAY_LOG_LEVEL ??= "WARN";
  // Provider keys need nothing here: MEMEX_LAUNCHER_ISOLATED_ENV in the
  // namespace .env (writeOverrides) makes that file, with provider-keys.env
  // appended, the stack's only env source besides the launcher defaults.
  return env;
}

export async function waitForApp(baseUrl) {
  const deadline = Date.now() + 120_000;
  let lastError = "";
  while (Date.now() < deadline) {
    try {
      const response = await fetch(new URL("/runtime-config.js", baseUrl), {
        signal: AbortSignal.timeout(5_000),
      });
      await response.arrayBuffer();
      if (response.ok) return;
      lastError = `status ${response.status}`;
    } catch (error) {
      lastError = error.message;
    }
    await sleep(1_000);
  }
  throw new Error(`The web app at ${baseUrl} did not answer: ${lastError}`);
}

export async function launcherStatusJson(home, cacheDir) {
  const { stdout } = await execFileAsync(
    process.execPath,
    [launcherCli, "status", "--json", "--home", home, "--cache-dir", cacheDir],
    { cwd: repoRoot, env: launcherEnv() },
  );
  const parsed = JSON.parse(stdout);
  return Array.isArray(parsed) ? parsed : (parsed.services ?? []);
}
