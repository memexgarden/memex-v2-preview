import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { mobileRoot, readShell } from "./deploy/release/mobile-closure.mjs";
import {
  MOBILE_APP_BUNDLE_PATHSPECS,
  MOBILE_SHARE_RECEPTOR_PATHSPECS,
} from "./deploy/release/mobile-inputs.mjs";
import {
  computeBuildKey,
  computePassKey,
  decideReviewMode,
  filesInMobileApp,
  findCachedBuild,
  readPassCache,
  selectAndroidAvd,
  SHARE_SCENARIO_PATH,
  validatePrerequisites,
  writePassRecord,
} from "./dev/local-mobile-review-plan.mjs";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

test("MOBILE_APP_BUNDLE_PATHSPECS matches tracked mobile + common sources and excludes tests and fastlane", () => {
  const files = execFileSync(
    "git",
    ["ls-files", "-z", "--", ...MOBILE_APP_BUNDLE_PATHSPECS],
    { cwd: repoRoot, encoding: "utf8", maxBuffer: 1 << 28 },
  )
    .split("\0")
    .filter(Boolean);

  assert.ok(files.includes("client/touchpoints/mobile/index.js"));
  assert.ok(files.includes("client/touchpoints/mobile/app.config.ts"));
  assert.ok(
    files.includes("common/src/features/core/logic/use-logic-state.ts"),
  );
  assert.ok(
    files.includes(
      "common/src/features/mobile-saved-page/utils/bridge-protocol.ts",
    ),
  );

  assert.equal(
    files.some((f) => /\.(?:test|spec)\.|__tests__|\.e2e\.ts$/.test(f)),
    false,
    "bundle pathspecs must exclude test files",
  );
  assert.equal(
    files.some(
      (f) =>
        f.startsWith("client/touchpoints/mobile/fastlane/") ||
        f.startsWith("client/touchpoints/mobile/store-listings/") ||
        f.startsWith("client/touchpoints/mobile/docs/"),
    ),
    false,
    "bundle pathspecs must exclude fastlane, store-listings, and docs",
  );
  assert.equal(
    files.includes("client/src/features/mobile-saved-page/ui/index.tsx"),
    false,
    "web-only share receptor UI must not be in MOBILE_APP_BUNDLE_PATHSPECS",
  );
});

test("MOBILE_SHARE_RECEPTOR_PATHSPECS covers the four contract paths", () => {
  const files = execFileSync(
    "git",
    ["ls-files", "-z", "--", ...MOBILE_SHARE_RECEPTOR_PATHSPECS],
    { cwd: repoRoot, encoding: "utf8", maxBuffer: 1 << 28 },
  )
    .split("\0")
    .filter(Boolean);

  assert.ok(
    files.includes("client/touchpoints/web/mobile-saved-page-main.tsx"),
  );
  assert.ok(
    files.includes("client/src/features/mobile-saved-page/ui/index.tsx"),
  );
  assert.ok(
    files.includes(
      "common/src/features/mobile-saved-page/utils/bridge-protocol.ts",
    ),
  );
  assert.ok(
    files.includes(
      "client/src/features/mobile-bottom-sheet/ui/sheet-button.tsx",
    ),
  );
});

test("decideReviewMode picks full, share-only, or skip based on changed inputs", () => {
  const fullBundle = decideReviewMode({
    bundleChanged: ["client/touchpoints/mobile/src/app.ts"],
    nativeChanged: false,
    shareReceptorChanged: [],
  });
  assert.equal(fullBundle.mode, "full");
  assert.deepEqual(fullBundle.scenarios, []);

  const fullNative = decideReviewMode({
    bundleChanged: [],
    nativeChanged: true,
    nativeChangedPlatforms: ["ios"],
    shareReceptorChanged: [],
  });
  assert.equal(fullNative.mode, "full");
  assert.match(fullNative.reason, /native fingerprint changed \(ios\)/);

  const fullWinsOverShare = decideReviewMode({
    bundleChanged: [
      "common/src/features/mobile-saved-page/utils/bridge-protocol.ts",
    ],
    nativeChanged: false,
    shareReceptorChanged: [
      "common/src/features/mobile-saved-page/utils/bridge-protocol.ts",
    ],
  });
  assert.equal(fullWinsOverShare.mode, "full");

  const shareOnly = decideReviewMode({
    bundleChanged: [],
    nativeChanged: false,
    shareReceptorChanged: [
      "client/src/features/mobile-saved-page/ui/index.tsx",
    ],
  });
  assert.equal(shareOnly.mode, "share-only");
  assert.deepEqual(shareOnly.scenarios, [SHARE_SCENARIO_PATH]);

  const skipped = decideReviewMode({
    bundleChanged: [],
    nativeChanged: false,
    shareReceptorChanged: [],
  });
  assert.equal(skipped.mode, "skip");
});

test("pass cache key stays stable across unrelated commits and invalidates on relevant input changes", () => {
  const baseParams = {
    mode: "share-only",
    platforms: ["ios", "android"],
    nativeFingerprints: { ios: "fp-ios-1", android: "fp-android-1" },
    bundleHash: "bundle-1",
    shareReceptorHash: "receptor-1",
    mobileE2eHash: "e2e-1",
    shareScenarioHash: "share-e2e-1",
  };
  const keyA = computePassKey(baseParams);
  const keySame = computePassKey({
    ...baseParams,
    platforms: ["android", "ios"],
    mobileE2eHash: "unrelated-other-mobile-test-changed",
  });
  assert.equal(keyA, keySame);

  const keyReceptorChanged = computePassKey({
    ...baseParams,
    shareReceptorHash: "receptor-2",
  });
  assert.notEqual(keyA, keyReceptorChanged);

  const fullKeyA = computePassKey({ ...baseParams, mode: "full" });
  const fullKeyE2eChanged = computePassKey({
    ...baseParams,
    mode: "full",
    mobileE2eHash: "e2e-2",
  });
  assert.notEqual(fullKeyA, fullKeyE2eChanged);

  const cacheDir = mkdtempSync(path.join(os.tmpdir(), "mobile-review-cache-"));
  try {
    assert.deepEqual(readPassCache(cacheDir), { passes: {} });
    writePassRecord(cacheDir, keyA, {
      mode: "share-only",
      finishedAt: "2026-12-21T00:00:00.000Z",
    });
    const loaded = readPassCache(cacheDir);
    assert.equal(loaded.passes[keyA]?.passed, true);
    assert.equal(loaded.passes[keyReceptorChanged], undefined);
  } finally {
    rmSync(cacheDir, { recursive: true, force: true });
  }
});

test("findCachedBuild selects exact key for full runs and newest matching namespace build for share-only runs", () => {
  const cacheDir = mkdtempSync(path.join(os.tmpdir(), "mobile-build-cache-"));
  try {
    const keyOld = computeBuildKey({
      platform: "ios",
      nativeFingerprint: "fp1",
      bundleHash: "b1",
      baseUrl: "http://localhost:4410",
      publishableKeyHash: "pk1",
    });
    const keyNew = computeBuildKey({
      platform: "ios",
      nativeFingerprint: "fp1",
      bundleHash: "b2",
      baseUrl: "http://localhost:4410",
      publishableKeyHash: "pk1",
    });
    const keyOtherNs = computeBuildKey({
      platform: "ios",
      nativeFingerprint: "fp1",
      bundleHash: "b3",
      baseUrl: "http://localhost:4510",
      publishableKeyHash: "pk2",
    });

    for (const [key, baseUrl, publishableKeyHash, builtAt] of [
      [keyOld, "http://localhost:4410", "pk1", "2026-12-20T10:00:00.000Z"],
      [keyNew, "http://localhost:4410", "pk1", "2026-12-21T10:00:00.000Z"],
      [keyOtherNs, "http://localhost:4510", "pk2", "2026-12-22T10:00:00.000Z"],
    ] as const) {
      const dir = path.join(cacheDir, "builds", "ios", key);
      mkdirSync(path.join(dir, "Memex.app"), { recursive: true });
      writeFileSync(
        path.join(dir, "metadata.json"),
        JSON.stringify({ buildKey: key, baseUrl, publishableKeyHash, builtAt }),
      );
    }

    const latest = findCachedBuild({
      cacheDir,
      platform: "ios",
      baseUrl: "http://localhost:4410",
      publishableKeyHash: "pk1",
    });
    assert.equal(latest?.buildKey, keyNew);

    const exact = findCachedBuild({
      cacheDir,
      platform: "ios",
      exactKey: keyOld,
    });
    assert.equal(exact?.buildKey, keyOld);

    const missing = findCachedBuild({
      cacheDir,
      platform: "ios",
      baseUrl: "http://localhost:9999",
      publishableKeyHash: "pk-none",
    });
    assert.equal(missing, null);
  } finally {
    rmSync(cacheDir, { recursive: true, force: true });
  }
});

const simulators = (states: Record<string, string>) => ({
  devices: {
    "com.apple.CoreSimulator.SimRuntime.iOS-18-0": [
      { udid: "OLD", name: "iPhone 16", state: states.OLD, isAvailable: true },
    ],
    "com.apple.CoreSimulator.SimRuntime.iOS-27-0": [
      { udid: "IPAD", name: "iPad Pro", state: "Shutdown", isAvailable: true },
      { udid: "NEW", name: "iPhone 18", state: states.NEW, isAvailable: true },
    ],
  },
});

async function withLeaseRoot(
  run: (lease: typeof import("./dev/mobile-device-lease.mjs")) => Promise<void>,
) {
  const root = mkdtempSync(path.join(os.tmpdir(), "mobile-leases-"));
  const previous = process.env.MEMEX_MOBILE_LEASE_ROOT;
  process.env.MEMEX_MOBILE_LEASE_ROOT = root;
  try {
    await run(await import(`./dev/mobile-device-lease.mjs?root=${root}`));
  } finally {
    if (previous === undefined) delete process.env.MEMEX_MOBILE_LEASE_ROOT;
    else process.env.MEMEX_MOBILE_LEASE_ROOT = previous;
    rmSync(root, { recursive: true, force: true });
  }
}

test("two reviews never get the same simulator, nor one that somebody uses", async () => {
  await withLeaseRoot(async ({ leaseIosSimulator }) => {
    const claimed = new Set<string>();
    const simctlJson = simulators({ OLD: "Shutdown", NEW: "Shutdown" });
    const first = await leaseIosSimulator({ simctlJson, claimed });
    const second = await leaseIosSimulator({ simctlJson, claimed });
    assert.equal(first?.udid, "NEW");
    assert.equal(second?.udid, "OLD");
    assert.equal(await leaseIosSimulator({ simctlJson, claimed }), null);

    await first?.release();
    const booted = simulators({ OLD: "Shutdown", NEW: "Booted" });
    assert.equal(
      await leaseIosSimulator({ simctlJson: booted, claimed }),
      null,
      "a simulator that somebody booted is not free",
    );
    assert.equal(
      await leaseIosSimulator({ simctlJson, claimed: new Set(["NEW"]) }),
      null,
      "a simulator that an agent-device session drives is not free",
    );
    const again = await leaseIosSimulator({ simctlJson, claimed });
    assert.equal(again?.udid, "NEW");
  });
});

test("a review takes over the simulator that a killed review left booted", async () => {
  await withLeaseRoot(async ({ leaseIosSimulator }) => {
    const root = String(process.env.MEMEX_MOBILE_LEASE_ROOT);
    const gone = spawnSync(process.execPath, ["-e", ""]).pid;
    mkdirSync(path.join(root, "NEW"));
    writeFileSync(path.join(root, "NEW", `${gone}-NEW.x`), "");
    const lease = await leaseIosSimulator({
      simctlJson: simulators({ OLD: "Shutdown", NEW: "Booted" }),
      claimed: new Set(),
    });
    assert.equal(lease?.udid, "NEW");
  });
});

test("reviews that start together get their own emulator ports and never stop a running emulator", async () => {
  await withLeaseRoot(async ({ leaseAndroidPort }) => {
    const stopEmulator = () => assert.fail("stopped an emulator in use");
    const runningSerials = ["emulator-5554", "emulator-5558"];
    for (let round = 0; round < 25; round += 1) {
      const leases = await Promise.all(
        Array.from({ length: 4 }, () =>
          leaseAndroidPort({ runningSerials, stopEmulator }),
        ),
      );
      const serials = leases.map((lease) => lease?.serial);
      assert.equal(new Set(serials).size, 4);
      assert.ok(!serials.includes("emulator-5558"));
      await Promise.all(leases.map((lease) => lease?.release()));
    }
  });
});

test("selectAndroidAvd skips the Play Store image and an AVD that another program locks", () => {
  const avds = ["memex_google_play_36", "memex_a", "memex_b"];
  assert.equal(selectAndroidAvd({ avds }), "memex_a");
  assert.equal(selectAndroidAvd({ avds, lockedAvds: ["memex_a"] }), "memex_b");
  assert.throws(
    () => selectAndroidAvd({ avds, lockedAvds: ["memex_a", "memex_b"] }),
    /Another program runs memex_a and memex_b/,
  );
  assert.equal(selectAndroidAvd({ avds: [] }), null);
});

test("shared code counts as an app change only when the app imports it", () => {
  assert.deepEqual(
    filesInMobileApp(
      [
        "client/touchpoints/mobile/src/app.ts",
        "common/src/features/agent-actions/types.ts",
        "common/src/features/core/logic/use-logic-state.ts",
      ],
      readShell(repoRoot),
    ),
    [
      "client/touchpoints/mobile/src/app.ts",
      "common/src/features/core/logic/use-logic-state.ts",
    ],
  );
});

test("a deleted shared file counts as an app change while the app imports it", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "mobile-shell-"));
  try {
    mkdirSync(path.join(root, mobileRoot, "app"), { recursive: true });
    mkdirSync(path.join(root, mobileRoot, "src"), { recursive: true });
    writeFileSync(
      path.join(root, mobileRoot, "index.js"),
      'import { used } from "@app/common/used";\n',
    );
    const deleted = ["common/src/unused.ts", "common/src/used.ts"];
    assert.deepEqual(filesInMobileApp(deleted, readShell(root)), [
      "common/src/used.ts",
    ]);

    mkdirSync(path.join(root, "common/src"), { recursive: true });
    writeFileSync(path.join(root, "common/src/used.ts"), "");
    assert.deepEqual(
      filesInMobileApp(["common/src/used.ios.ts"], readShell(root)),
      ["common/src/used.ios.ts"],
      "the app then uses the generic file on iOS",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("validatePrerequisites returns actionable startup instructions for every missing prerequisite", () => {
  const missingAll = validatePrerequisites({
    namespace: "mobile",
    namespaceInfo: null,
    namespaceReachable: false,
    namespaceKeyStatus: null,
    webBuildStale: false,
    hasE2eBin: false,
    hasAgentDeviceBin: false,
    hasIosSimulator: false,
    isMacOs: true,
    primaryProgramCacheHint: "/tmp/programs",
  });
  assert.equal(missingAll.length, 3);
  assert.match(missingAll.join("\n"), /pnpm install/);
  assert.match(missingAll.join("\n"), /No available iPhone simulator/);
  assert.match(
    missingAll.join("\n"),
    /pnpm run e2e:ns up mobile --port-offset 1200 --cache-dir \/tmp\/programs/,
  );

  const staleAndMissingKeys = validatePrerequisites({
    namespace: "mobile",
    namespaceInfo: { baseUrl: "http://localhost:4410", portOffset: 1200 },
    namespaceReachable: false,
    namespaceKeyStatus: {
      missing: ["STRIPE_SECRET_KEY", "OPENROUTER_API_KEY"],
      publishableKey: "pk_test",
    },
    webBuildStale: true,
    hasE2eBin: true,
    hasAgentDeviceBin: true,
    hasIosSimulator: true,
    isMacOs: true,
  });
  assert.equal(staleAndMissingKeys.length, 3);
  assert.match(staleAndMissingKeys.join("\n"), /not running/);
  assert.match(
    staleAndMissingKeys.join("\n"),
    /STRIPE_SECRET_KEY, OPENROUTER_API_KEY/,
  );
  assert.match(
    staleAndMissingKeys.join("\n"),
    /pnpm run e2e:ns build --web && pnpm run e2e:ns refresh mobile/,
  );
});
