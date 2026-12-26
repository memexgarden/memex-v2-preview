// agent-device keeps an installed helper app that is newer than its own, but
// a newer helper can speak another protocol: text input then fails. This puts
// the project's version back. agent-device itself installs a missing helper
// and updates an older one.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { claimedDevices } from "../../../../scripts/dev/mobile-device-lease.mjs";

const ADB_TIMEOUT_MS = 30_000;

/** The helper apps in the agent-device package that the project installs. */
export function projectHelpers(projectRoot) {
  const root = path.join(projectRoot, "node_modules/agent-device");
  const { version } = JSON.parse(
    readFileSync(path.join(root, "package.json"), "utf8"),
  );
  return ["ime-helper", "snapshot-helper"].map((name) => {
    const dist = path.join(root, "android", name, "dist");
    const manifest = JSON.parse(
      readFileSync(
        path.join(
          dist,
          `agent-device-android-${name}-${version}.manifest.json`,
        ),
        "utf8",
      ),
    );
    return {
      packageName: manifest.packageName,
      versionCode: manifest.versionCode,
      apkPath: path.join(dist, manifest.assetName),
    };
  });
}

function runAdb(serial, args) {
  return execFileSync("adb", ["-s", serial, ...args], {
    encoding: "utf8",
    timeout: ADB_TIMEOUT_MS,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function installedVersion(adb, packageName) {
  // The filter also matches longer package names.
  const line = adb([
    "shell",
    "cmd",
    "package",
    "list",
    "packages",
    "--show-versioncode",
    packageName,
  ])
    .split(/\r?\n/)
    .find((entry) => entry.startsWith(`package:${packageName} `));
  if (!line) return undefined;
  const version = /\bversionCode:(\d+)/.exec(line)?.[1];
  if (!version) throw new Error(`No version code in "${line}".`);
  return Number(version);
}

/** Call it before agent-device first uses the emulator. */
export function replaceNewerHelpers({
  serial,
  projectRoot,
  log,
  adb = (args) => runAdb(serial, args),
  claimed = claimedDevices,
}) {
  // Never change the apps on a physical phone.
  if (!/^emulator-\d+$/.test(serial)) return;
  for (const helper of projectHelpers(projectRoot)) {
    const { packageName, versionCode, apkPath } = helper;
    const installed = installedVersion(adb, packageName);
    if (installed === undefined || installed <= versionCode) continue;
    const mismatch = `${packageName} on ${serial} has version code ${installed}, but this project needs ${versionCode}`;
    if (claimed().has(serial)) {
      throw new Error(
        `${mismatch}. Another agent-device session uses this emulator. Close that session or use another emulator.`,
      );
    }
    log(`${mismatch}; replacing it`);
    try {
      // Images with the Play Store refuse a downgrade in place.
      adb(["uninstall", packageName]);
      adb(["install", apkPath]);
    } catch (error) {
      throw new Error(
        `${mismatch}, and replacing it failed: ${String(error.stderr || error.message).trim()}`,
        { cause: error },
      );
    }
    const now = installedVersion(adb, packageName);
    if (now !== versionCode) {
      throw new Error(
        `${mismatch}, and after replacing it the version code is ${now ?? "missing"}.`,
      );
    }
  }
}
