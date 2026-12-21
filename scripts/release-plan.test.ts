import assert from "node:assert/strict";
import test from "node:test";
import {
  formatGithubOutputs,
  parseReleaseTargets,
  planRelease,
} from "./deploy/release/plan.mjs";
import { RELEASE_TARGET_IDS } from "./deploy/release/targets.mjs";

const ALL_HASHES = Object.fromEntries(
  RELEASE_TARGET_IDS.map((id, index) => [id, `hash-${index}-new`]),
);

test("empty RELEASE_TARGETS schedules nothing", () => {
  const plan = planRelease({
    currentHashes: ALL_HASHES,
    ledger: {},
    releaseTargets: "",
  });
  assert.deepEqual(plan.scheduled, {});
  assert.deepEqual(plan.dropped, []);
  for (const map of Object.values(plan.workflows)) {
    assert.deepEqual(map, {});
  }
});

test("schedules only targets listed in RELEASE_TARGETS whose hash changed", () => {
  const ledger = {
    backend: { hash: ALL_HASHES.backend, sha: "111" },
    sdk: { hash: "old-sdk-hash", sha: "111" },
    "plugin-claude": { hash: ALL_HASHES["plugin-claude"], sha: "111" },
  };
  const plan = planRelease({
    currentHashes: ALL_HASHES,
    ledger,
    releaseTargets: "backend, sdk, plugin-claude, plugin-chatgpt",
  });

  assert.deepEqual(plan.workflows.backend, {});
  assert.deepEqual(plan.workflows.sdk, { sdk: ALL_HASHES.sdk });
  assert.deepEqual(plan.workflows.agentPlugins, {
    "plugin-chatgpt": ALL_HASHES["plugin-chatgpt"],
  });
  assert.deepEqual(plan.workflows.extension, {});
  assert.deepEqual(plan.workflows.obsidian, {});
});

test("drops mobile-ota-<platform> when mobile-native-<platform> ships", () => {
  const ledger = {
    "mobile-native-android": {
      hash: ALL_HASHES["mobile-native-android"],
      sha: "111",
    },
  };
  const plan = planRelease({
    currentHashes: ALL_HASHES,
    ledger,
    releaseTargets:
      "mobile-native-ios,mobile-ota-ios,mobile-native-android,mobile-ota-android",
  });

  // The native job also records the bundle it ships for the update target.
  assert.deepEqual(plan.workflows.mobileNative, {
    "mobile-native-ios": ALL_HASHES["mobile-native-ios"],
    "mobile-ota-ios": ALL_HASHES["mobile-ota-ios"],
  });
  assert.deepEqual(plan.workflows.mobileOta, {
    "mobile-ota-android": ALL_HASHES["mobile-ota-android"],
  });
  assert.deepEqual(plan.dropped, [
    { target: "mobile-ota-ios", reason: "superseded by mobile-native-ios" },
  ]);
});

test("keeps mobile-ota-ios when mobile-native-ios changed but is not enabled", () => {
  const plan = planRelease({
    currentHashes: ALL_HASHES,
    ledger: {},
    releaseTargets: "mobile-ota-ios",
  });

  assert.deepEqual(plan.workflows.mobileNative, {});
  assert.deepEqual(plan.workflows.mobileOta, {
    "mobile-ota-ios": ALL_HASHES["mobile-ota-ios"],
  });
  assert.deepEqual(plan.dropped, []);
});

test("rejects unknown target IDs in RELEASE_TARGETS", () => {
  assert.throws(
    () => parseReleaseTargets("sdk,not-a-target"),
    /Unknown release target "not-a-target"/,
  );
});

test("formats workflow outputs for GITHUB_OUTPUT", () => {
  const plan = planRelease({
    currentHashes: ALL_HASHES,
    ledger: {},
    releaseTargets: "backend,extension,plugin-grok",
  });
  const lines = formatGithubOutputs({ plan, currentHashes: ALL_HASHES });
  const map = Object.fromEntries(
    lines.map((line) => {
      const idx = line.indexOf("=");
      return [line.slice(0, idx), line.slice(idx + 1)];
    }),
  );

  assert.equal(map.backend_hash, ALL_HASHES.backend);
  assert.equal(map.backend_has_targets, "true");
  assert.equal(map.extension_has_targets, "true");
  assert.equal(map.obsidian_has_targets, "false");
  assert.equal(map.agent_plugins_has_targets, "true");
  assert.deepEqual(JSON.parse(map.agent_plugins_targets), {
    "plugin-grok": ALL_HASHES["plugin-grok"],
  });
  assert.deepEqual(JSON.parse(map.hashes), ALL_HASHES);
});

test("a store build does not record the update target when updates are switched off", () => {
  const plan = planRelease({
    currentHashes: ALL_HASHES,
    ledger: {},
    releaseTargets: "mobile-native-ios",
  });

  assert.deepEqual(plan.workflows.mobileNative, {
    "mobile-native-ios": ALL_HASHES["mobile-native-ios"],
  });
});
