/**
 * CI device provider for native black-box runs on GitHub-hosted runners.
 *
 * Modelled on `testing/e2e/mobile/local-device-provider.ts`, with runner
 * defaults so a CI job needs no hardcoded device ID:
 * - iOS (macOS runner): uses `E2E_MOBILE_DEVICE_ID` if set, otherwise prefers
 *   an already-booted available iPhone simulator or boots the first available
 *   iPhone on the newest installed iOS runtime, and shuts it down on release.
 * - Android (Ubuntu runner with an emulator started by the workflow): uses
 *   `E2E_MOBILE_DEVICE_ID` if set, otherwise picks the first online emulator
 *   from `adb devices`, waits until the system and package manager answer
 *   within the engine's adb budget, configures Chrome to skip first-run
 *   prompts for share scenarios, and forwards the E2E namespace ports via
 *   `adb reverse`.
 * - Gives every run an isolated `agent-device` daemon under
 *   `E2E_MOBILE_AGENT_DEVICE_STATE_ROOT` (default `.cache/e2e/agent-device-ci`)
 *   and stops that daemon on release so no background process lingers.
 */
import type { DeviceLease, DeviceProvider } from "@e2e-dev/mobile";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const DEFAULT_STATE_ROOT = ".cache/e2e/agent-device-ci";
// Half the e2e engine's 10 s adb budget, so a ready emulator has headroom.
const ADB_CALL_MS = 5_000;
const ANDROID_READY_MS = 240_000;
const APP_INSTALL_MS = 180_000;

interface CiLease extends DeviceLease {
  bootedByProvider: boolean;
  platform: "ios" | "android";
  reversedPorts: string[];
  stateDir: string;
  projectRoot: string;
}

interface SimctlDevice {
  udid: string;
  name: string;
  state: string;
  isAvailable: boolean;
}

interface RankedSimulator extends SimctlDevice {
  runtimeMajor: number;
  runtimeMinor: number;
}

function parseIosRuntimeVersion(
  runtimeId: string,
): [number, number] | undefined {
  const match = /\.iOS-(\d+)-(\d+)$/.exec(runtimeId);
  if (!match) return undefined;
  return [Number(match[1]), Number(match[2])];
}

function iosSimulators(): RankedSimulator[] {
  const listing = execFileSync(
    "xcrun",
    ["simctl", "list", "devices", "available", "-j"],
    { encoding: "utf8" },
  );
  const { devices } = JSON.parse(listing) as {
    devices: Record<string, SimctlDevice[]>;
  };
  const ranked: RankedSimulator[] = [];
  for (const [runtimeId, entries] of Object.entries(devices)) {
    const version = parseIosRuntimeVersion(runtimeId);
    if (!version) continue;
    for (const entry of entries) {
      if (!entry.isAvailable) continue;
      ranked.push({
        ...entry,
        runtimeMajor: version[0],
        runtimeMinor: version[1],
      });
    }
  }
  return ranked.sort((a, b) => {
    if (b.runtimeMajor !== a.runtimeMajor)
      return b.runtimeMajor - a.runtimeMajor;
    if (b.runtimeMinor !== a.runtimeMinor)
      return b.runtimeMinor - a.runtimeMinor;
    return a.name.localeCompare(b.name);
  });
}

function selectIosSimulator(
  wanted: string | undefined,
  candidates: RankedSimulator[],
): RankedSimulator {
  if (wanted) {
    const exact = candidates.find((candidate) => candidate.udid === wanted);
    if (!exact) {
      throw new Error(`No available iOS simulator with UDID ${wanted}.`);
    }
    return exact;
  }
  const iphones = candidates.filter((candidate) =>
    candidate.name.includes("iPhone"),
  );
  const booted = iphones.find((candidate) => candidate.state === "Booted");
  if (booted) return booted;
  const preferred =
    iphones.find(
      (candidate) =>
        !candidate.name.includes("SE") && !candidate.name.includes("mini"),
    ) ?? iphones[0];
  if (!preferred) {
    throw new Error(
      "No available iPhone simulator found via `xcrun simctl list devices available`.",
    );
  }
  return preferred;
}

function muteSimulator(udid: string): void {
  try {
    execFileSync("xcrun", [
      "simctl",
      "spawn",
      udid,
      "defaults",
      "write",
      "com.apple.preferences.sounds",
      "keyboard",
      "-bool",
      "NO",
    ]);
  } catch {
    // Non-fatal on runtimes where the sound preference domain is absent.
  }
}

function adb(serial: string, ...args: string[]): string {
  return execFileSync("adb", ["-s", serial, ...args], {
    encoding: "utf8",
    timeout: ADB_CALL_MS,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function onlineAndroidDevices(): string[] {
  const output = execFileSync("adb", ["devices"], {
    encoding: "utf8",
    timeout: ADB_CALL_MS,
    stdio: ["ignore", "pipe", "pipe"],
  });
  return output
    .split("\n")
    .slice(1)
    .map((line) => line.trim().split(/\s+/))
    .filter(([id, state]) => Boolean(id) && state === "device")
    .map(([id]) => id!);
}

function selectAndroidSerial(wanted: string | undefined): string {
  if (wanted) return wanted;
  const devices = onlineAndroidDevices();
  const emulator = devices.find((id) => id.startsWith("emulator-"));
  if (emulator) return emulator;
  if (devices.length === 1) return devices[0]!;
  throw new Error(
    devices.length === 0
      ? "No online Android emulator found via `adb devices`. Start an emulator or set E2E_MOBILE_DEVICE_ID."
      : `Multiple Android devices online (${devices.join(", ")}); set E2E_MOBILE_DEVICE_ID.`,
  );
}

function androidNotReady(serial: string): string | undefined {
  try {
    if (adb(serial, "shell", "getprop", "sys.boot_completed") !== "1") {
      return "sys.boot_completed is not 1";
    }
    if (adb(serial, "shell", "echo", "ready") !== "ready") {
      return "adb shell echo did not answer";
    }
    if (!adb(serial, "shell", "pm", "path", "android").startsWith("package:")) {
      return "the package manager does not answer";
    }
    return undefined;
  } catch (error) {
    const err = error as { code?: string; stderr?: string; message?: string };
    return err.code === "ETIMEDOUT"
      ? `an adb call took longer than ${ADB_CALL_MS} ms`
      : String(err.stderr || err.message || error)
          .trim()
          .split("\n")[0];
  }
}

async function waitForAndroidReady(
  serial: string,
  signal: AbortSignal,
): Promise<void> {
  const started = Date.now();
  let problem = androidNotReady(serial);
  while (problem) {
    if (signal.aborted) {
      throw new Error(`Aborted while waiting for ${serial}: ${problem}.`);
    }
    if (Date.now() - started > ANDROID_READY_MS) {
      throw new Error(
        `${serial} was not ready after ${ANDROID_READY_MS / 1000} s: ${problem}.`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    problem = androidNotReady(serial);
  }
}

// Share scenarios start in Chrome. Suppress first-run prompts and grant
// notification permission so the browser renders the shared page directly.
function prepareChrome(serial: string): void {
  adb(
    serial,
    "shell",
    'echo "_ --disable-fre --no-default-browser-check --no-first-run" > /data/local/tmp/chrome-command-line',
  );
  try {
    adb(
      serial,
      "shell",
      "pm",
      "grant",
      "com.android.chrome",
      "android.permission.POST_NOTIFICATIONS",
    );
  } catch {
    // Older API levels or images without Chrome runtime permission reject grant.
  }
  try {
    adb(serial, "shell", "am", "force-stop", "com.android.chrome");
  } catch {
    // Ignore when Chrome is not running.
  }
}

// Each scenario uninstalls the app before it installs a fresh copy. A new
// emulator has no copy yet, and the engine reports that as a failed uninstall.
function installAppOnce(serial: string, appPath: string): void {
  execFileSync("adb", ["-s", serial, "install", "-r", appPath], {
    timeout: APP_INSTALL_MS,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function namespacePorts(projectRoot: string, namespace: string): string[] {
  const file = path.join(
    projectRoot,
    ".cache/e2e",
    namespace,
    "namespace.json",
  );
  const stack = JSON.parse(readFileSync(file, "utf8")) as {
    baseUrl: string;
    apiUrl: string;
  };
  return [
    ...new Set([new URL(stack.baseUrl).port, new URL(stack.apiUrl).port]),
  ];
}

function daemonStateDir(
  request: {
    env: Readonly<Record<string, string | undefined>>;
    projectRoot: string;
  },
  deviceId: string,
): string {
  const root =
    request.env.E2E_MOBILE_AGENT_DEVICE_STATE_ROOT?.trim() ||
    DEFAULT_STATE_ROOT;
  return path.resolve(request.projectRoot, root, deviceId);
}

function stopAgentDeviceDaemon(projectRoot: string, stateDir: string): void {
  if (!existsSync(stateDir)) return;
  const bin = path.join(projectRoot, "node_modules/.bin/agent-device");
  if (!existsSync(bin)) return;
  try {
    execFileSync(bin, ["daemon", "stop", "--state-dir", stateDir], {
      stdio: "ignore",
      timeout: 15_000,
    });
  } catch {
    // Best-effort cleanup so a daemon error never masks a test result.
  }
}

const provider: DeviceProvider = {
  name: "ci-device",
  async acquire(request): Promise<CiLease> {
    if (request.slots > 1) {
      throw new Error(
        "The CI device provider drives one device per job; run with one worker.",
      );
    }
    const wanted = request.env.E2E_MOBILE_DEVICE_ID?.trim();
    if (request.platform === "ios") {
      const device = selectIosSimulator(wanted, iosSimulators());
      const bootedByProvider = device.state !== "Booted";
      if (bootedByProvider) {
        request.log(
          `booting ${device.name} (iOS ${device.runtimeMajor}.${device.runtimeMinor}, ${device.udid})`,
        );
        execFileSync("xcrun", ["simctl", "bootstatus", device.udid, "-b"], {
          stdio: "ignore",
        });
      }
      muteSimulator(device.udid);
      const stateDir = daemonStateDir(request, device.udid);
      return {
        id: device.udid,
        deviceId: device.udid,
        client: { stateDir },
        bootedByProvider,
        platform: "ios",
        reversedPorts: [],
        stateDir,
        projectRoot: request.projectRoot,
      };
    }

    const serial = selectAndroidSerial(wanted);
    request.log(`waiting for Android emulator ${serial}`);
    await waitForAndroidReady(serial, request.signal);
    prepareChrome(serial);
    const appPath = request.env.E2E_MOBILE_APP_PATH;
    if (appPath) installAppOnce(serial, appPath);
    const namespace = request.env.E2E_NAMESPACE?.trim();
    const ports = namespace
      ? namespacePorts(request.projectRoot, namespace)
      : [];
    for (const port of ports) {
      adb(serial, "reverse", `tcp:${port}`, `tcp:${port}`);
    }
    const stateDir = daemonStateDir(request, serial);
    return {
      id: serial,
      deviceId: serial,
      client: { stateDir },
      bootedByProvider: false,
      platform: "android",
      reversedPorts: ports,
      stateDir,
      projectRoot: request.projectRoot,
    };
  },
  async release(lease) {
    const ci = lease as CiLease;
    stopAgentDeviceDaemon(ci.projectRoot, ci.stateDir);
    if (ci.platform === "android") {
      for (const port of ci.reversedPorts) {
        try {
          adb(ci.id, "reverse", "--remove", `tcp:${port}`);
        } catch {
          // Ignore if the emulator already exited.
        }
      }
      return;
    }
    if (ci.bootedByProvider) {
      try {
        execFileSync("xcrun", ["simctl", "shutdown", ci.id], {
          stdio: "ignore",
        });
      } catch {
        // Ignore if the simulator already shut down.
      }
    }
  },
};

export default provider;
