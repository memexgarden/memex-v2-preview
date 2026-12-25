import assert from "node:assert/strict";
import test from "node:test";
import { formatGithubOutputs, planRelease } from "./deploy/release/plan.mjs";
import { RELEASE_TARGET_IDS } from "./deploy/release/targets.mjs";

const ALL_HASHES = Object.fromEntries(
  RELEASE_TARGET_IDS.map((id, index) => [id, `hash-${index}-new`]),
);

function liveLedger(): Record<string, { hash: string; sha: string }> {
  return Object.fromEntries(
    RELEASE_TARGET_IDS.map((id) => [id, { hash: ALL_HASHES[id], sha: "111" }]),
  );
}

test("schedules nothing when every target matches the ledger", () => {
  const ledger = liveLedger();
  const plan = planRelease({ currentHashes: ALL_HASHES, ledger });
  assert.deepEqual(plan.scheduled, {});
  assert.deepEqual(plan.dropped, []);
  for (const map of Object.values(plan.workflows)) {
    assert.deepEqual(map, {});
  }
});

test("schedules every target whose hash changed", () => {
  const ledger = liveLedger();
  ledger.sdk = { hash: "old-sdk-hash", sha: "111" };
  delete ledger["plugin-chatgpt"];
  const plan = planRelease({ currentHashes: ALL_HASHES, ledger });

  assert.deepEqual(plan.workflows.backend, {});
  assert.deepEqual(plan.workflows.sdk, { sdk: ALL_HASHES.sdk });
  assert.deepEqual(plan.workflows.agentPlugins, {
    "plugin-chatgpt": ALL_HASHES["plugin-chatgpt"],
  });
  assert.deepEqual(plan.workflows.extension, {});
  assert.deepEqual(plan.workflows.obsidian, {});
});

test("a rehearsal schedules every target on its own, even when live", () => {
  const plan = planRelease({
    currentHashes: ALL_HASHES,
    ledger: liveLedger(),
    rehearsal: true,
  });

  assert.deepEqual(plan.scheduled, ALL_HASHES);
  assert.deepEqual(plan.dropped, []);
  assert.deepEqual(plan.workflows.mobileNative, {
    "mobile-native-ios": ALL_HASHES["mobile-native-ios"],
    "mobile-native-android": ALL_HASHES["mobile-native-android"],
  });
  assert.deepEqual(plan.workflows.mobileOta, {
    "mobile-ota-ios": ALL_HASHES["mobile-ota-ios"],
    "mobile-ota-android": ALL_HASHES["mobile-ota-android"],
  });
});

test("drops mobile-ota-<platform> when mobile-native-<platform> ships", () => {
  const ledger = {
    "mobile-native-android": {
      hash: ALL_HASHES["mobile-native-android"],
      sha: "111",
    },
  };
  const plan = planRelease({ currentHashes: ALL_HASHES, ledger });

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

test("formats workflow outputs for GITHUB_OUTPUT", () => {
  const ledger = liveLedger();
  for (const id of ["web", "backend-auth", "extension", "plugin-grok"]) {
    delete ledger[id];
  }
  const plan = planRelease({ currentHashes: ALL_HASHES, ledger });
  const lines = formatGithubOutputs({ plan, currentHashes: ALL_HASHES });
  const map = Object.fromEntries(
    lines.map((line) => {
      const idx = line.indexOf("=");
      return [line.slice(0, idx), line.slice(idx + 1)];
    }),
  );

  assert.equal(map.backend_target_ids, "web,backend-auth");
  assert.deepEqual(JSON.parse(map.backend_targets), {
    web: ALL_HASHES.web,
    "backend-auth": ALL_HASHES["backend-auth"],
  });
  assert.equal(map.backend_has_targets, "true");
  assert.equal(map.extension_has_targets, "true");
  assert.equal(map.obsidian_has_targets, "false");
  assert.equal(map.agent_plugins_has_targets, "true");
  assert.deepEqual(JSON.parse(map.agent_plugins_targets), {
    "plugin-grok": ALL_HASHES["plugin-grok"],
  });
  assert.deepEqual(JSON.parse(map.hashes), ALL_HASHES);
});
