import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  getChatgptPluginDownloadFileName,
  getChatgptPluginReleaseVersion,
  getGrokPluginDownloadFileName,
  readReleaseVersionConfig,
} from "./build-tools/release-version.mjs";
import {
  applyReleaseVersions,
  compareDotVersions,
  setReleaseVersionsOnDisk,
  VERSIONED_TARGET_IDS,
} from "./deploy/release/set-release-versions.mjs";

const STRICT_SEMVER = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const CHROME_VERSION = /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){3}$/;
const MARKETING_VERSION = /^\d{4}\.[1-9]\d?\.[1-9]\d*$/;
// Older than the fixed dates below, so a committed version bump cannot break them.
const EXTENSION_BASELINE = "2026.12.19.1";

test("repo config/release-version.json validates with chatgptPlugin rename", async () => {
  const config = await readReleaseVersionConfig();
  assert.equal("codexPlugin" in config, false);
  assert.ok(config.chatgptPlugin?.version);
  assert.equal(
    getChatgptPluginReleaseVersion(config),
    config.chatgptPlugin.version,
  );
  assert.equal(getChatgptPluginDownloadFileName(), "memex-chatgpt.zip");
  assert.equal(getGrokPluginDownloadFileName(), "memex-grok.zip");
});

test("formats every versioned target within store limits", async () => {
  const baseConfig = {
    ...(await readReleaseVersionConfig()),
    version: EXTENSION_BASELINE,
  };
  const { nextConfig, versions } = applyReleaseVersions({
    config: baseConfig,
    targets: VERSIONED_TARGET_IDS,
    runNumber: 42,
    date: new Date("2026-12-21T15:30:00Z"),
  });

  // Chrome extension: YYYY.M.D.<run>, each part <= 65535
  assert.match(versions.extension, CHROME_VERSION);
  assert.equal(versions.extension, "2026.12.21.42");
  for (const part of versions.extension.split(".").map(Number)) {
    assert.ok(part >= 0 && part <= 65535);
  }

  // iOS: YYYY.M.(D*10000+run) marketing version + base 1000 plus run buildNumber
  assert.match(nextConfig.mobileApp.ios.version, MARKETING_VERSION);
  assert.equal(nextConfig.mobileApp.ios.version, "2026.12.210042");
  assert.equal(nextConfig.mobileApp.ios.buildNumber, "1042");
  assert.equal(versions["mobile-native-ios"], "2026.12.210042+1042");

  // Android: YYYY.M.(D*10000+run) versionName + base 1000 plus run versionCode
  assert.match(nextConfig.mobileApp.android.version, MARKETING_VERSION);
  assert.equal(nextConfig.mobileApp.android.version, "2026.12.210042");
  assert.equal(nextConfig.mobileApp.android.versionCode, 1042);
  assert.equal(versions["mobile-native-android"], "2026.12.210042+1042");

  // Semver targets: obsidian, sdk, plugin-claude, plugin-chatgpt, plugin-grok
  for (const targetId of [
    "obsidian",
    "sdk",
    "plugin-claude",
    "plugin-chatgpt",
    "plugin-grok",
  ]) {
    assert.match(versions[targetId], STRICT_SEMVER, `${targetId} semver`);
    assert.equal(versions[targetId], "2026.12.210042");
  }
});

test("strictly increases across consecutive runs, days, months, and years", async () => {
  const baseConfig = {
    ...(await readReleaseVersionConfig()),
    version: EXTENSION_BASELINE,
  };
  const sequence = [
    { runNumber: 1, date: "2026-12-21T00:01:00Z" },
    { runNumber: 2, date: "2026-12-21T00:02:00Z" },
    { runNumber: 2, date: "2026-12-22T00:00:00Z" },
    { runNumber: 3, date: "2026-12-22T23:59:00Z" },
    { runNumber: 4, date: "2026-12-31T23:59:00Z" },
    { runNumber: 5, date: "2027-01-01T00:00:00Z" },
  ];

  const results = sequence.map((step) =>
    applyReleaseVersions({
      config: baseConfig,
      targets: VERSIONED_TARGET_IDS,
      runNumber: step.runNumber,
      date: new Date(step.date),
    }),
  );

  for (let i = 1; i < results.length; i += 1) {
    const prev = results[i - 1];
    const curr = results[i];

    // Chrome extension strictly increases
    assert.equal(
      compareDotVersions(curr.versions.extension, prev.versions.extension),
      1,
      `extension step ${i}`,
    );

    // Semver targets strictly increase
    for (const id of [
      "obsidian",
      "sdk",
      "plugin-claude",
      "plugin-chatgpt",
      "plugin-grok",
    ]) {
      assert.equal(
        compareDotVersions(curr.versions[id], prev.versions[id]),
        1,
        `${id} step ${i}`,
      );
    }

    // iOS marketing version strictly increases
    const iosMarketingCmp = compareDotVersions(
      curr.nextConfig.mobileApp.ios.version,
      prev.nextConfig.mobileApp.ios.version,
    );
    assert.ok(iosMarketingCmp > 0, `iOS version step ${i}`);
    const iosBuildDiff =
      Number(curr.nextConfig.mobileApp.ios.buildNumber) -
      Number(prev.nextConfig.mobileApp.ios.buildNumber);
    assert.ok(iosMarketingCmp > 0 || iosBuildDiff > 0, `iOS step ${i}`);

    // Android versionCode increases whenever runNumber increases
    if (sequence[i].runNumber > sequence[i - 1].runNumber) {
      assert.ok(
        curr.nextConfig.mobileApp.android.versionCode >
          prev.nextConfig.mobileApp.android.versionCode,
        `Android versionCode step ${i}`,
      );
    }
  }
});

test("remains strictly greater than an already-higher committed baseline", async () => {
  const baseConfig = await readReleaseVersionConfig();
  const higherBaseline = structuredClone(baseConfig);
  higherBaseline.version = "2026.12.21.500";
  higherBaseline.sdk.version = "2026.12.210500";
  assert.ok(higherBaseline.mobileApp.ios);
  assert.ok(higherBaseline.mobileApp.android);
  higherBaseline.mobileApp.ios.buildNumber = "100";
  higherBaseline.mobileApp.android.versionCode = 200;

  const run1 = applyReleaseVersions({
    config: higherBaseline,
    targets: ["extension", "sdk", "mobile-native-ios", "mobile-native-android"],
    runNumber: 1,
    date: new Date("2026-12-21T12:00:00Z"),
  });
  const run2 = applyReleaseVersions({
    config: higherBaseline,
    targets: ["extension", "sdk", "mobile-native-ios", "mobile-native-android"],
    runNumber: 2,
    date: new Date("2026-12-21T12:05:00Z"),
  });

  assert.equal(
    compareDotVersions(run1.versions.extension, "2026.12.21.500"),
    1,
  );
  assert.equal(
    compareDotVersions(run2.versions.extension, run1.versions.extension),
    1,
  );
  assert.equal(compareDotVersions(run1.versions.sdk, "2026.12.210500"), 1);
  assert.equal(compareDotVersions(run2.versions.sdk, run1.versions.sdk), 1);
  assert.equal(run1.nextConfig.mobileApp.ios.buildNumber, "101");
  assert.equal(run2.nextConfig.mobileApp.ios.buildNumber, "102");
  assert.equal(run1.nextConfig.mobileApp.android.versionCode, 201);
  assert.equal(run2.nextConfig.mobileApp.android.versionCode, 202);
});

test("rejects Chrome part overflow, Android versionCode overflow, and unversioned targets", async () => {
  const baseConfig = await readReleaseVersionConfig();

  assert.throws(
    () =>
      applyReleaseVersions({
        config: baseConfig,
        targets: ["extension"],
        runNumber: 65536,
        date: new Date("2026-12-21T00:00:00Z"),
      }),
    /Chrome Web Store part limit/,
  );

  assert.throws(
    () =>
      applyReleaseVersions({
        config: baseConfig,
        targets: ["mobile-native-android"],
        runNumber: 2_100_000_001,
        date: new Date("2026-12-21T00:00:00Z"),
      }),
    /Google Play limit/,
  );

  assert.throws(
    () =>
      applyReleaseVersions({
        config: baseConfig,
        targets: ["backend"],
        runNumber: 1,
        date: new Date("2026-12-21T00:00:00Z"),
      }),
    /does not use config\/release-version\.json/,
  );
});

test("setReleaseVersionsOnDisk writes updated config without altering unrequested targets", async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "release-version-disk-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const baseConfig = await readReleaseVersionConfig();
  const configPath = path.join(dir, "release-version.json");
  writeFileSync(configPath, `${JSON.stringify(baseConfig, null, 2)}\n`);

  const versions = await setReleaseVersionsOnDisk({
    configPath,
    targets: "sdk,plugin-chatgpt",
    runNumber: 7,
    date: new Date("2026-12-21T08:00:00Z"),
  });

  assert.deepEqual(versions, {
    sdk: "2026.12.210007",
    "plugin-chatgpt": "2026.12.210007",
  });

  const written = JSON.parse(readFileSync(configPath, "utf8"));
  assert.equal(written.sdk.version, "2026.12.210007");
  assert.equal(written.chatgptPlugin.version, "2026.12.210007");
  assert.equal(written.version, baseConfig.version);
  assert.equal(written.obsidian.version, baseConfig.obsidian.version);
});
