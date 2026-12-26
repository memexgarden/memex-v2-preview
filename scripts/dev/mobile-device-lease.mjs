// Gives each local mobile review its own simulator or emulator. Reviews of
// several worktrees run at the same time, and each installs its own build under
// the same app ID, so two of them must never meet on one device.

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  folderLockHeld,
  processAlive,
  tryFolderLock,
} from "../../testing/e2e/scripts/folder-lock.mjs";
import {
  androidPortCandidates,
  iosCandidates,
} from "./local-mobile-review-plan.mjs";

const leaseRoot =
  process.env.MEMEX_MOBILE_LEASE_ROOT?.trim() ||
  path.join(os.homedir(), ".cache/memex-locks/mobile-devices");

/** Device IDs that a live agent-device session drives, such as T3 Code's. */
export function claimedDevices(
  claimsDir = process.env.AGENT_DEVICE_CLAIMS_DIR?.trim() ||
    path.join(os.homedir(), ".agent-device/device-claims"),
) {
  let files;
  try {
    files = readdirSync(claimsDir).filter((file) => file.endsWith(".json"));
  } catch (error) {
    if (error.code === "ENOENT") return new Set();
    throw error;
  }
  const claimed = new Set();
  for (const file of files) {
    let claim;
    try {
      claim = JSON.parse(readFileSync(path.join(claimsDir, file), "utf8"));
    } catch (error) {
      // A session that ended just now removed its claim.
      if (error.code === "ENOENT") continue;
      throw error;
    }
    if (processAlive(claim.ownerPid))
      claimed.add(claim.deviceKey.split(":").at(-1));
  }
  return claimed;
}

function lease(id) {
  return tryFolderLock(path.join(leaseRoot, id));
}

export function leasedByReview(id) {
  return folderLockHeld(path.join(leaseRoot, id));
}

/**
 * Leases a simulator that is shut down, so nobody uses it. One that is booted
 * is taken only when a review that stopped halfway left it like that.
 *
 * @param {{
 *   simctlJson: {
 *     devices: Record<
 *       string,
 *       { udid: string, name: string, state: string, isAvailable: boolean }[]
 *     >,
 *   },
 *   preferredUdid?: string,
 *   claimed?: Set<string>,
 * }} options
 */
export async function leaseIosSimulator({
  simctlJson,
  preferredUdid,
  claimed = claimedDevices(),
}) {
  for (const device of iosCandidates(simctlJson, preferredUdid)) {
    if (claimed.has(device.udid)) continue;
    const lock = await lease(device.udid);
    if (!lock) continue;
    if (
      device.state === "Shutdown" ||
      lock.abandoned ||
      device.udid === preferredUdid
    )
      return { ...device, release: lock.release };
    await lock.release();
  }
  return null;
}

/** Leases a free emulator port, for an emulator that the review boots itself. */
export async function leaseAndroidPort({ runningSerials, stopEmulator }) {
  for (const port of androidPortCandidates()) {
    const serial = `emulator-${port}`;
    const lock = await lease(serial);
    if (!lock) continue;
    const running = runningSerials.includes(serial);
    if (running && lock.abandoned) stopEmulator(serial);
    else if (running) {
      await lock.release();
      continue;
    }
    return { serial, port, release: lock.release };
  }
  return null;
}

export function shutDownSimulator(udid) {
  try {
    execFileSync("xcrun", ["simctl", "shutdown", udid], {
      stdio: ["ignore", "ignore", "pipe"],
    });
  } catch (error) {
    // The device provider already shut it down.
    if (!String(error.stderr).includes("current state: Shutdown")) throw error;
  }
}
