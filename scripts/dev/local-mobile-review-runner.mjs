/* oxlint-disable no-console -- Local review progress and results go to the terminal. */
// Device detection, cached Release app builds, and sequential native E2E
// execution for scripts/dev/local-mobile-review.mjs.

import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  appBinaryName,
  CACHE_REL_DIR,
  computeBuildKey,
  findCachedBuild,
  selectAndroidAvd,
} from "./local-mobile-review-plan.mjs";
import {
  leaseAndroidPort,
  leaseIosSimulator,
  leasedByReview,
  shutDownSimulator,
} from "./mobile-device-lease.mjs";
import { emulatorArgs } from "../../testing/e2e/mobile/scripts/emulator-args.mjs";

const ADB_CALL_MS = 5_000;
const ANDROID_READY_MS = 240_000;

function log(line) {
  console.log(`[local-mobile-review] ${line}`);
}

export const preferredIosUdid =
  process.env.MEMEX_MOBILE_REVIEW_IOS_DEVICE_ID?.trim() ||
  process.env.E2E_MOBILE_DEVICE_ID?.trim() ||
  undefined;

export function listSimulators() {
  try {
    return JSON.parse(
      execFileSync("xcrun", ["simctl", "list", "devices", "-j"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }),
    );
  } catch {
    // Without Xcode there are none, and the prerequisites say what to install.
    return {};
  }
}

function androidSdkDir() {
  return (
    process.env.ANDROID_HOME ||
    process.env.ANDROID_SDK_ROOT ||
    path.join(process.env.HOME ?? "", "Library/Android/sdk")
  );
}

function runningEmulators() {
  return execFileSync("adb", ["devices"], {
    encoding: "utf8",
    timeout: ADB_CALL_MS,
    stdio: ["ignore", "pipe", "pipe"],
  })
    .split("\n")
    .slice(1)
    .map((line) => line.trim().split(/\s+/)[0])
    .filter((serial) => serial.startsWith("emulator-"));
}

function avdOf(serial) {
  try {
    return adb(serial, "emu", "avd", "name").split(/\r?\n/)[0];
  } catch {
    return null; // It is starting or stopping.
  }
}

/** The AVD that a review can boot, or null on a machine without Android. */
export function detectAndroidAvd() {
  const emulatorBin = path.join(androidSdkDir(), "emulator/emulator");
  if (!existsSync(emulatorBin)) return null;
  let running;
  try {
    running = runningEmulators();
  } catch {
    return null;
  }
  const avds = execFileSync(emulatorBin, ["-list-avds"], {
    encoding: "utf8",
    timeout: ADB_CALL_MS,
    stdio: ["ignore", "pipe", "pipe"],
  })
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  return selectAndroidAvd({
    avds,
    lockedAvds: running
      .filter((serial) => !leasedByReview(serial))
      .map(avdOf)
      .filter(Boolean),
    preferredAvd:
      process.env.MEMEX_MOBILE_REVIEW_ANDROID_AVD?.trim() ||
      process.env.E2E_FULL_ANDROID_AVD?.trim(),
  });
}

function stopEmulator(serial) {
  try {
    adb(serial, "emu", "kill");
  } catch {
    // It already stopped.
  }
}

/**
 * Leases a device that no other review, T3 Code or person uses. `release`
 * shuts it down, so no simulator or emulator stays behind.
 */
async function leaseDevice(platform) {
  const leased =
    platform === "ios"
      ? await leaseIosSimulator({
          simctlJson: listSimulators(),
          preferredUdid: preferredIosUdid,
        })
      : await leaseAndroidPort({
          runningSerials: runningEmulators(),
          stopEmulator,
        });
  if (!leased) {
    throw new Error(
      platform === "ios" && preferredIosUdid
        ? `Simulator ${preferredIosUdid} is in use. Unset the device ID to use a free one.`
        : `No free ${platform} device: every one is booted or leased by another review.`,
    );
  }
  const id = platform === "ios" ? leased.udid : leased.serial;
  // A simulator that a person named and booted stays as it was.
  const keep =
    platform === "ios" && preferredIosUdid && leased.state === "Booted";
  return {
    id,
    port: leased.port,
    async release() {
      if (platform === "android") stopEmulator(id);
      else if (!keep) shutDownSimulator(id);
      await leased.release();
    },
  };
}

function runCommand(repoRoot, command, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: repoRoot,
      stdio: "inherit",
      ...options,
    });
    children.add(child);
    child.on("error", (error) => {
      children.delete(child);
      console.error(
        `[local-mobile-review] Failed to run ${command}: ${error.message}`,
      );
      resolve(1);
    });
    child.on("exit", (code, signal) => {
      children.delete(child);
      resolve(code ?? (signal ? 1 : 0));
    });
  });
}

function cloneArtifact(src, dest) {
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(path.dirname(dest), { recursive: true });
  cpSync(src, dest, { recursive: true });
}

export async function ensureAppBuild({
  repoRoot,
  cacheDir,
  mode,
  namespace,
  platform,
  nativeFingerprint,
  bundleHash,
  baseUrl,
  publishableKeyHash,
}) {
  const buildKey = computeBuildKey({
    platform,
    nativeFingerprint,
    bundleHash,
    baseUrl,
    publishableKeyHash,
  });

  if (mode === "share-only") {
    const latest = findCachedBuild({
      cacheDir,
      platform,
      baseUrl,
      publishableKeyHash,
    });
    if (latest) {
      log(
        `Reusing cached ${platform} app build (${latest.buildKey}) for share-only run.`,
      );
      return latest;
    }
    log(
      `No cached ${platform} app build found for ${namespace}; building one now.`,
    );
  } else {
    const exact = findCachedBuild({
      cacheDir,
      platform,
      exactKey: buildKey,
    });
    if (exact) {
      log(`Reusing cached ${platform} app build (${buildKey}).`);
      return exact;
    }
  }

  const binaryName = appBinaryName(platform);
  const defaultOutApp = path.join(
    repoRoot,
    ".cache/e2e",
    `${namespace}-app`,
    platform,
    binaryName,
  );
  const latestSameNs = findCachedBuild({
    cacheDir,
    platform,
    baseUrl,
    publishableKeyHash,
  });
  const hermesc = path.join(
    repoRoot,
    "client/touchpoints/mobile/ios/Pods/hermes-engine/destroot/bin/hermesc",
  );
  const canSwapIosBundle =
    platform === "ios" &&
    mode === "full" &&
    latestSameNs?.nativeFingerprint === nativeFingerprint &&
    existsSync(defaultOutApp) &&
    existsSync(hermesc);

  const buildArgs = [
    "testing/e2e/mobile/scripts/build-app.mjs",
    namespace,
    platform,
    ...(canSwapIosBundle ? ["--swap-bundle"] : []),
  ];
  log(
    `Building ${platform} Release app (${canSwapIosBundle ? "bundle swap" : "full build"})...`,
  );
  const exitCode = await runCommand(repoRoot, process.execPath, buildArgs);
  if (exitCode !== 0 || !existsSync(defaultOutApp)) {
    throw new Error(
      `Failed to build ${platform} Release app (exit ${exitCode}).`,
    );
  }

  const entryDir = path.join(cacheDir, "builds", platform, buildKey);
  const cachedAppPath = path.join(entryDir, binaryName);
  cloneArtifact(defaultOutApp, cachedAppPath);
  const metadata = {
    platform,
    buildKey,
    nativeFingerprint,
    bundleHash,
    namespace,
    baseUrl,
    publishableKeyHash,
    builtAt: new Date().toISOString(),
  };
  writeFileSync(
    path.join(entryDir, "metadata.json"),
    `${JSON.stringify(metadata, null, 2)}\n`,
  );
  return { ...metadata, appPath: cachedAppPath };
}

function adb(serial, ...args) {
  return execFileSync("adb", ["-s", serial, ...args], {
    encoding: "utf8",
    timeout: ADB_CALL_MS,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function androidNotReady(serial) {
  try {
    if (adb(serial, "shell", "getprop", "sys.boot_completed") !== "1") {
      return "sys.boot_completed is not 1";
    }
    if (adb(serial, "shell", "echo", "ready") !== "ready") {
      return "adb shell echo did not answer";
    }
    if (!adb(serial, "shell", "pm", "path", "android").startsWith("package:")) {
      return "package manager does not answer";
    }
    return null;
  } catch (error) {
    return error.code === "ETIMEDOUT"
      ? `adb timed out after ${ADB_CALL_MS} ms`
      : String(error.stderr || error.message)
          .trim()
          .split("\n")[0];
  }
}

async function stopProcess(proc) {
  if (proc.exitCode !== null || proc.signalCode !== null) return;
  const exit = once(proc, "exit");
  proc.kill("SIGTERM");
  const force = setTimeout(() => proc.kill("SIGKILL"), 10_000);
  await exit;
  clearTimeout(force);
}

async function bootAndroidAvd({ avd, serial, port, interrupted }) {
  const emulatorBin = path.join(androidSdkDir(), "emulator/emulator");
  log(`Booting Android AVD ${avd} on ${serial}...`);
  const proc = spawn(emulatorBin, emulatorArgs({ avd, port, shared: true }), {
    stdio: "ignore",
  });
  let spawnError;
  proc.on("error", (error) => {
    spawnError = error;
  });
  try {
    await waitUntilReady({ avd, serial, proc, interrupted });
  } catch (error) {
    // adb does not list an emulator that is still starting, so `emu kill`
    // cannot stop it.
    if (!spawnError) await stopProcess(proc);
    throw spawnError ?? error;
  }
  prepareChrome(serial);
}

async function waitUntilReady({ avd, serial, proc, interrupted }) {
  const started = Date.now();
  let problem = androidNotReady(serial);
  while (problem) {
    interrupted.throwIfAborted();
    if (proc.exitCode !== null || proc.signalCode !== null) {
      throw new Error(`Android emulator ${avd} exited before becoming ready.`);
    }
    if (Date.now() - started > ANDROID_READY_MS) {
      throw new Error(
        `Android emulator ${serial} was not ready after ${ANDROID_READY_MS / 1000} s: ${problem}`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    problem = androidNotReady(serial);
  }
}

// Share-from-browser scenarios then skip the first-run prompts.
function prepareChrome(serial) {
  adb(
    serial,
    "shell",
    'echo "_ --disable-fre --no-default-browser-check --no-first-run" > /data/local/tmp/chrome-command-line',
  );
  adb(
    serial,
    "shell",
    "pm",
    "grant",
    "com.android.chrome",
    "android.permission.POST_NOTIFICATIONS",
  );
  adb(serial, "shell", "am", "force-stop", "com.android.chrome");
}

function stopAgentDeviceDaemon(repoRoot, agentDeviceBin, deviceId) {
  const stateDir = path.join(repoRoot, CACHE_REL_DIR, "agent-device", deviceId);
  if (!existsSync(stateDir)) return;
  try {
    execFileSync(agentDeviceBin, ["daemon", "stop", "--state-dir", stateDir], {
      stdio: "ignore",
      timeout: 15_000,
    });
  } catch {
    // Daemon may already be stopped.
  }
}

const children = new Set();

// Only while a review holds a device. At any other time a signal ends the
// process as usual, because nothing has to be given back.
function holdSignals() {
  const interrupted = new AbortController();
  const stop = (signal) => {
    interrupted.abort(new Error(`Stopped by ${signal}.`));
    for (const child of children) child.kill(signal);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  return {
    interrupted: interrupted.signal,
    dispose() {
      process.off("SIGINT", stop);
      process.off("SIGTERM", stop);
    },
  };
}

export async function runMobileE2e({
  repoRoot,
  e2eBin,
  agentDeviceBin,
  namespace,
  platform,
  appPath,
  scenarios,
  androidAvd,
}) {
  const { interrupted, dispose } = holdSignals();
  let device;
  try {
    device = await leaseDevice(platform);
    if (platform === "android") {
      await bootAndroidAvd({
        avd: androidAvd,
        serial: device.id,
        port: device.port,
        interrupted,
      });
    }
    interrupted.throwIfAborted();
    log(
      `Running ${scenarios.length ? scenarios.join(", ") : "full mobile suite"} on ${platform} (${device.id})...`,
    );
    const code = await runCommand(
      repoRoot,
      e2eBin,
      [
        "run",
        "--config",
        "e2e.mobile.config.ts",
        "--output",
        `testing/e2e/.artifacts/local-mobile-review-${platform}`,
        ...scenarios,
      ],
      {
        env: {
          ...process.env,
          E2E_NAMESPACE: namespace,
          E2E_MOBILE_PLATFORM: platform,
          E2E_MOBILE_PROVIDER: "testing/e2e/mobile/local-device-provider.ts",
          E2E_MOBILE_APP_ID:
            platform === "android"
              ? "garden.memex.mobile"
              : "garden.memex.go.main",
          E2E_MOBILE_APP_PATH: appPath,
          E2E_MOBILE_DEVICE_ID: device.id,
          E2E_MOBILE_AGENT_DEVICE_STATE_ROOT: path.join(
            CACHE_REL_DIR,
            "agent-device",
          ),
        },
      },
    );
    interrupted.throwIfAborted();
    return code;
  } finally {
    try {
      if (device) {
        stopAgentDeviceDaemon(repoRoot, agentDeviceBin, device.id);
        await device.release();
      }
    } finally {
      dispose();
    }
  }
}
