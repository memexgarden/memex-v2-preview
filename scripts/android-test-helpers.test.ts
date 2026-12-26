import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  projectHelpers,
  replaceNewerHelpers,
} from "../testing/e2e/mobile/scripts/android-helpers.mjs";

const projectRoot = fileURLToPath(new URL("..", import.meta.url));
const helpers = projectHelpers(projectRoot);
const ime = helpers[0]!;
const snapshot = helpers[1]!;
const NEWER = 99_000;

/** An emulator that keeps its installed packages, and answers as adb does. */
function emulator(
  packages: Record<string, number>,
  { failOn, keepOld }: { failOn?: string; keepOld?: boolean } = {},
) {
  const installed = new Map(Object.entries(packages));
  const changes: string[] = [];
  const adb = (args: string[]): string => {
    if (args[0] !== "shell") changes.push(args[0]!);
    if (args[0] === failOn) {
      throw Object.assign(new Error("adb failed"), {
        stderr: "device said no",
      });
    }
    if (args[0] === "uninstall") {
      if (!keepOld) installed.delete(args[1]!);
    } else if (args[0] === "install") {
      const helper = helpers.find(({ apkPath }) => apkPath === args[1])!;
      if (!keepOld) installed.set(helper.packageName, helper.versionCode);
    } else {
      return [...installed]
        .filter(([name]) => name.includes(args.at(-1)!))
        .map(([name, version]) => `package:${name} versionCode:${version}\n`)
        .join("");
    }
    return "Success\n";
  };
  return { installed, changes, adb };
}

function replace(
  device: ReturnType<typeof emulator>,
  { serial = "emulator-5554", claimed = new Set<string>() } = {},
) {
  replaceNewerHelpers({
    serial,
    projectRoot,
    log: () => {},
    adb: device.adb,
    claimed: () => claimed,
  });
}

test("a newer helper is replaced, and no other package changes", () => {
  const device = emulator({
    [`${ime.packageName}.other`]: NEWER,
    [ime.packageName]: NEWER,
    [snapshot.packageName]: NEWER,
    "garden.memex.mobile": NEWER,
  });
  replace(device);
  assert.deepEqual(Object.fromEntries(device.installed), {
    [`${ime.packageName}.other`]: NEWER,
    [ime.packageName]: ime.versionCode,
    [snapshot.packageName]: snapshot.versionCode,
    "garden.memex.mobile": NEWER,
  });
});

for (const [name, packages] of [
  ["the same", { [ime.packageName]: ime.versionCode }],
  ["an older", { [ime.packageName]: ime.versionCode - 1 }],
  ["a missing", {}],
] as const) {
  test(`${name} helper is left to agent-device`, () => {
    const device = emulator(packages);
    replace(device);
    assert.deepEqual(device.changes, []);
  });
}

for (const failOn of ["uninstall", "install"]) {
  test(`a failed ${failOn} stops the run with the reason`, () => {
    const device = emulator({ [ime.packageName]: NEWER }, { failOn });
    assert.throws(
      () => replace(device),
      /needs \d+, and replacing it failed: device said no/,
    );
  });
}

test("a helper that is still newer after the replacement stops the run", () => {
  const device = emulator({ [ime.packageName]: NEWER }, { keepOld: true });
  assert.throws(() => replace(device), /after replacing it .* is 99000/);
});

test("an emulator that another session uses stops the run unchanged", () => {
  const device = emulator({ [ime.packageName]: NEWER });
  assert.throws(
    () => replace(device, { claimed: new Set(["emulator-5554"]) }),
    /Another agent-device session/,
  );
  assert.deepEqual(device.changes, []);
});

test("a physical phone is never changed", () => {
  const device = emulator({ [ime.packageName]: NEWER });
  replace(device, { serial: "R5CT10ABCDE" });
  assert.deepEqual(device.changes, []);
});

test("a session in the claims folder of AGENT_DEVICE_CLAIMS_DIR stops the run", (t) => {
  const claimsDir = mkdtempSync(path.join(os.tmpdir(), "device-claims-"));
  const before = process.env.AGENT_DEVICE_CLAIMS_DIR;
  t.after(() => {
    if (before === undefined) delete process.env.AGENT_DEVICE_CLAIMS_DIR;
    else process.env.AGENT_DEVICE_CLAIMS_DIR = before;
    rmSync(claimsDir, { recursive: true });
  });
  process.env.AGENT_DEVICE_CLAIMS_DIR = claimsDir;
  writeFileSync(
    path.join(claimsDir, "claim.json"),
    JSON.stringify({
      ownerPid: process.pid,
      deviceKey: "android:emulator-5554",
    }),
  );
  const device = emulator({ [ime.packageName]: NEWER });

  assert.throws(
    () =>
      replaceNewerHelpers({
        serial: "emulator-5554",
        projectRoot,
        log: () => {},
        adb: device.adb,
      }),
    /Another agent-device session uses this emulator/,
  );
  assert.deepEqual(device.changes, []);
});
