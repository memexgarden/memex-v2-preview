/* oxlint-disable no-console -- Local review progress and results go to the terminal. */
// Device detection, cached Release app builds, and sequential native E2E
// execution for scripts/dev/local-mobile-review.mjs.

import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  appBinaryName,
  CACHE_REL_DIR,
  computeBuildKey,
  findCachedBuild,
  selectAndroidTarget,
  selectIosSimulator,
} from "./local-mobile-review-plan.mjs";

const ADB_CALL_MS = 5_000;
const ANDROID_READY_MS = 240_000;

function log(line) {
  console.log(`[local-mobile-review] ${line}`);
}

export function detectIosSimulator() {
  if (process.platform !== "darwin") return null;
  try {
    const raw = execFileSync("xcrun", ["simctl", "list", "devices", "-j"], {
      encoding: "utf8",
    });
    const preferred =
      process.env.MEMEX_MOBILE_REVIEW_IOS_DEVICE_ID?.trim() ||
      process.env.E2E_MOBILE_DEVICE_ID?.trim() ||
      undefined;
    return selectIosSimulator(JSON.parse(raw), preferred);
  } catch {
    return null;
  }
}

function androidSdkDir() {
  return (
    process.env.ANDROID_HOME ||
    process.env.ANDROID_SDK_ROOT ||
    path.join(process.env.HOME ?? "", "Library/Android/sdk")
  );
}

export function detectAndroidTarget() {
  let runningSerials = [];
  try {
    const out = execFileSync("adb", ["devices"], {
      encoding: "utf8",
      timeout: ADB_CALL_MS,
      stdio: ["ignore", "pipe", "pipe"],
    });
    runningSerials = out
      .split("\n")
      .slice(1)
      .map((line) => line.trim().split(/\s+/))
      .filter((parts) => parts.length >= 2 && parts[1] === "device")
      .map((parts) => parts[0]);
  } catch {
    return null;
  }

  let avds = [];
  const emulatorBin = path.join(androidSdkDir(), "emulator/emulator");
  if (existsSync(emulatorBin)) {
    try {
      avds = execFileSync(emulatorBin, ["-list-avds"], {
        encoding: "utf8",
        timeout: ADB_CALL_MS,
        stdio: ["ignore", "pipe", "pipe"],
      })
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
    } catch {
      avds = [];
    }
  }

  return selectAndroidTarget({
    runningSerials,
    avds,
    preferredSerial: process.env.MEMEX_MOBILE_REVIEW_ANDROID_SERIAL?.trim(),
    preferredAvd:
      process.env.MEMEX_MOBILE_REVIEW_ANDROID_AVD?.trim() ||
      process.env.E2E_FULL_ANDROID_AVD?.trim(),
  });
}

function runCommand(repoRoot, command, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: repoRoot,
      stdio: "inherit",
      ...options,
    });
    child.on("error", (error) => {
      console.error(
        `[local-mobile-review] Failed to run ${command}: ${error.message}`,
      );
      resolve(1);
    });
    child.on("exit", (code, signal) => resolve(code ?? (signal ? 1 : 0)));
  });
}

function cloneArtifact(src, dest) {
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(path.dirname(dest), { recursive: true });
  if (process.platform === "darwin") {
    try {
      execFileSync("cp", ["-cR", src, dest], { stdio: "ignore" });
      return;
    } catch {
      // Fall back to regular copy on non-APFS volumes.
    }
  }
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

async function bootAndroidAvd(target) {
  const port = /^emulator-(\d+)$/.exec(target.serial)?.[1];
  if (!port) {
    throw new Error(`Invalid Android emulator serial: ${target.serial}`);
  }
  const emulatorBin = path.join(androidSdkDir(), "emulator/emulator");
  log(`Booting Android AVD ${target.avd} on ${target.serial}...`);
  let exited = false;
  const proc = spawn(
    emulatorBin,
    [
      "-avd",
      target.avd,
      "-port",
      port,
      "-no-window",
      "-no-audio",
      "-no-boot-anim",
      "-no-snapshot-save",
    ],
    { stdio: "ignore" },
  );
  proc.on("exit", () => {
    exited = true;
  });
  const started = Date.now();
  let problem = androidNotReady(target.serial);
  while (problem) {
    if (exited) {
      throw new Error(
        `Android emulator ${target.avd} exited before becoming ready.`,
      );
    }
    if (Date.now() - started > ANDROID_READY_MS) {
      proc.kill("SIGTERM");
      throw new Error(
        `Android emulator ${target.serial} was not ready after ${ANDROID_READY_MS / 1000} s: ${problem}`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    problem = androidNotReady(target.serial);
  }
  // Prepare Chrome so share-from-browser scenarios skip first-run prompts.
  adb(
    target.serial,
    "shell",
    'echo "_ --disable-fre --no-default-browser-check --no-first-run" > /data/local/tmp/chrome-command-line',
  );
  adb(
    target.serial,
    "shell",
    "pm",
    "grant",
    "com.android.chrome",
    "android.permission.POST_NOTIFICATIONS",
  );
  adb(target.serial, "shell", "am", "force-stop", "com.android.chrome");
  return proc;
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

export async function runMobileE2e({
  repoRoot,
  e2eBin,
  agentDeviceBin,
  namespace,
  platform,
  deviceId,
  appPath,
  scenarios,
  androidTarget,
}) {
  let emulatorProc = null;
  const outputDir = `testing/e2e/.artifacts/local-mobile-review-${platform}`;
  const stateRoot = path.join(CACHE_REL_DIR, "agent-device");
  try {
    if (
      platform === "android" &&
      androidTarget &&
      !androidTarget.alreadyRunning
    ) {
      emulatorProc = await bootAndroidAvd(androidTarget);
    }
    const appId =
      platform === "android" ? "garden.memex.mobile" : "garden.memex.go.main";
    log(
      `Running ${scenarios.length ? scenarios.join(", ") : "full mobile suite"} on ${platform} (${deviceId})...`,
    );
    return await runCommand(
      repoRoot,
      e2eBin,
      [
        "run",
        "--config",
        "e2e.mobile.config.ts",
        "--output",
        outputDir,
        ...scenarios,
      ],
      {
        env: {
          ...process.env,
          E2E_NAMESPACE: namespace,
          E2E_MOBILE_PLATFORM: platform,
          E2E_MOBILE_PROVIDER: "testing/e2e/mobile/local-device-provider.ts",
          E2E_MOBILE_APP_ID: appId,
          E2E_MOBILE_APP_PATH: appPath,
          E2E_MOBILE_DEVICE_ID: deviceId,
          E2E_MOBILE_AGENT_DEVICE_STATE_ROOT: stateRoot,
        },
      },
    );
  } finally {
    stopAgentDeviceDaemon(repoRoot, agentDeviceBin, deviceId);
    if (
      platform === "android" &&
      androidTarget &&
      !androidTarget.alreadyRunning
    ) {
      try {
        adb(deviceId, "emu", "kill");
      } catch {
        emulatorProc?.kill("SIGTERM");
      }
    }
  }
}
