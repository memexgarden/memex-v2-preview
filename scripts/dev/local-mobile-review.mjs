#!/usr/bin/env node
/* oxlint-disable no-console -- Local review progress and results go to the terminal. */
// Local mobile review check wired into `ci:local:project` (run by pr:ship/pr:push).
//
// 1. Always validates share-receptor feature imports (check-share-receptor-paths.mjs).
// 2. Against the merge base with origin/main:
//    - Mobile app bundle or native fingerprint changed -> build Release app(s)
//      and run the full native suite (iOS always; Android when emulator/AVD available).
//    - Only share-receptor paths changed -> run only share-url-from-browser.e2e.ts
//      on the most recent cached app build (building one if none exists).
//    - Neither -> print one skip line and exit 0.
// 3. When native fingerprint changed, runs check-release-notes.mjs --base <mergeBase>.
// 4. Caches app builds and passes in .cache/local-mobile-review/ so commits
//    that do not touch mobile inputs never rebuild or rerun.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  checkShareReceptorPaths,
  formatShareReceptorViolations,
} from "../checks/check-share-receptor-paths.mjs";
import { checkReleaseNotes } from "../deploy/release/check-release-notes.mjs";
import {
  compareNativeFingerprintsAgainstBase,
  computeNativeFingerprints,
} from "../deploy/release/mobile-fingerprint.mjs";
import {
  CACHE_REL_DIR,
  computePassKey,
  decideReviewMode,
  hashPathspecs,
  listChangedFiles,
  MOBILE_APP_BUNDLE_PATHSPECS,
  MOBILE_E2E_PATHSPECS,
  MOBILE_SHARE_RECEPTOR_PATHSPECS,
  readNamespaceKeysStatus,
  readPassCache,
  resolveMergeBase,
  sha256,
  SHARE_SCENARIO_PATH,
  validatePrerequisites,
  writePassRecord,
} from "./local-mobile-review-plan.mjs";
import {
  detectAndroidTarget,
  detectIosSimulator,
  ensureAppBuild,
  runMobileE2e,
} from "./local-mobile-review-runner.mjs";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
const cacheDir = path.join(repoRoot, CACHE_REL_DIR);
const e2eBin = path.join(repoRoot, "node_modules/.bin/e2e");
const agentDeviceBin = path.join(repoRoot, "node_modules/.bin/agent-device");

function log(line) {
  console.log(`[local-mobile-review] ${line}`);
}

function primaryCheckoutProgramCacheHint() {
  if (existsSync(path.join(repoRoot, ".cache/native-backend/programs"))) {
    return null;
  }
  try {
    const first = execFileSync(
      "git",
      ["worktree", "list", "--porcelain", "-z"],
      { cwd: repoRoot, encoding: "utf8" },
    )
      .split("\0")[0]
      ?.slice("worktree ".length);
    if (first) {
      const candidate = path.join(first, ".cache/native-backend/programs");
      if (existsSync(candidate)) return candidate;
    }
  } catch {
    // Ignore worktree lookup errors.
  }
  return null;
}

async function isNamespaceReachable(baseUrl) {
  try {
    const response = await fetch(new URL("/runtime-config.js", baseUrl), {
      signal: AbortSignal.timeout(3_000),
    });
    await response.arrayBuffer();
    return response.ok;
  } catch {
    return false;
  }
}

async function isNamespaceWebStale(namespaceInfo) {
  try {
    const { partInputHash, readBuildState } = await import(
      path.join(repoRoot, "testing/e2e/scripts/namespace-build.mjs")
    );
    const installedDir = namespaceInfo?.parts?.web;
    if (typeof installedDir !== "string" || !installedDir) return false;
    const state = await readBuildState();
    const builtWeb = state?.parts?.web;
    if (!builtWeb || builtWeb.dir !== installedDir) return true;
    const currentHash = await partInputHash("web");
    if (builtWeb.hash === currentHash) return false;
    // pnpm scripts use .nvmrc's Node version; avoid false staleness if the
    // caller invoked this script with a different shell Node binary.
    const nvmrcPath = path.join(repoRoot, ".nvmrc");
    if (existsSync(nvmrcPath)) {
      const nvmrcVersion = `v${readFileSync(nvmrcPath, "utf8").trim().replace(/^v/, "")}`;
      if (nvmrcVersion !== process.version) {
        const { buildInputHash, buildParts } = await import(
          path.join(repoRoot, "testing/e2e/scripts/build-inputs.ts")
        );
        const part = buildParts.web;
        const nvmrcHash = await buildInputHash({
          repoRoot,
          prefix: `schema 1\0node ${nvmrcVersion}\0`,
          paths: part.paths,
          ignoredFiles: part.ignoredFiles,
          envNames: part.envNames,
          envPrefixes: part.envPrefixes,
        });
        if (builtWeb.hash === nvmrcHash) return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      base: { type: "string" },
      fresh: { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
    },
  });

  // 1. Always run the share-receptor import boundary check.
  const receptorCheck = checkShareReceptorPaths({ root: repoRoot });
  if (receptorCheck.violations.length > 0) {
    console.error(formatShareReceptorViolations(receptorCheck.violations));
    process.exit(1);
  }

  // 2. Compare working tree against merge base with origin/main.
  const base = resolveMergeBase(repoRoot, process.env, values.base);
  const bundleChanged = listChangedFiles(
    repoRoot,
    base.commit,
    MOBILE_APP_BUNDLE_PATHSPECS,
  );
  const shareReceptorChanged = listChangedFiles(
    repoRoot,
    base.commit,
    MOBILE_SHARE_RECEPTOR_PATHSPECS,
  );
  const nativeComparison = await compareNativeFingerprintsAgainstBase({
    repoRoot,
    baseCommit: base.commit,
  });

  const decision = decideReviewMode({
    bundleChanged,
    nativeChanged: nativeComparison.changed,
    nativeChangedPlatforms: nativeComparison.changedPlatforms,
    shareReceptorChanged,
  });

  if (decision.mode === "skip") {
    log(
      `Skipped mobile E2E (${decision.reason} since ${base.ref} @ ${base.commit.slice(0, 12)}).`,
    );
    return;
  }

  // 3. When native fingerprint changed, enforce store release notes against merge base.
  if (nativeComparison.changed) {
    const notesResult = await checkReleaseNotes({
      repoRoot,
      baseRef: base.commit,
      nativeFingerprintChanged: true,
      changedPlatforms: nativeComparison.changedPlatforms,
    });
    if (!notesResult.ok) {
      console.error(notesResult.message);
      process.exit(1);
    }
    log(notesResult.message);
  }

  // 4. Determine platforms (iOS always; Android when emulator/AVD is available)
  //    and check pass cache before requiring runtime prerequisites.
  const iosSimulator = detectIosSimulator();
  const androidTarget = detectAndroidTarget();
  const platforms = androidTarget ? ["ios", "android"] : ["ios"];
  if (!androidTarget) {
    log("No Android emulator or AVD available; running iOS only.");
  }

  const nativeFingerprints =
    nativeComparison.current ??
    (await computeNativeFingerprints(repoRoot, ["ios", "android"]));
  const bundleHash = hashPathspecs(repoRoot, MOBILE_APP_BUNDLE_PATHSPECS);
  const shareReceptorHash = hashPathspecs(
    repoRoot,
    MOBILE_SHARE_RECEPTOR_PATHSPECS,
  );
  const mobileE2eHash = hashPathspecs(repoRoot, MOBILE_E2E_PATHSPECS);
  const shareScenarioHash = hashPathspecs(repoRoot, [
    SHARE_SCENARIO_PATH,
    "testing/e2e/page-objects/mobile/browser-share-page-object.ts",
    "testing/e2e/page-objects/mobile/saved-screen-page-object.ts",
  ]);
  const passKey = computePassKey({
    mode: decision.mode,
    platforms,
    nativeFingerprints,
    bundleHash,
    shareReceptorHash,
    mobileE2eHash,
    shareScenarioHash,
  });

  if (values["dry-run"]) {
    log(
      `Mode: ${decision.mode} (${decision.reason}); platforms: ${platforms.join(", ")}; passKey: ${passKey}`,
    );
    return;
  }

  const fresh = values.fresh || process.env.MEMEX_MOBILE_REVIEW_FRESH === "1";
  if (!fresh) {
    const prior = readPassCache(cacheDir).passes[passKey];
    if (prior?.passed === true) {
      log(
        `Reusing cached ${decision.mode} mobile pass (${passKey}, recorded ${prior.finishedAt}).`,
      );
      return;
    }
  }

  // 5. Verify prerequisites strictly (fail with exact instructions, never silently skip).
  const namespace =
    process.env.MEMEX_MOBILE_REVIEW_NAMESPACE?.trim() ||
    process.env.E2E_NAMESPACE?.trim() ||
    "mobile";
  const namespaceHome = path.join(repoRoot, ".cache/e2e", namespace);
  const namespaceFile = path.join(namespaceHome, "namespace.json");
  const namespaceInfo = existsSync(namespaceFile)
    ? JSON.parse(readFileSync(namespaceFile, "utf8"))
    : null;
  const namespaceReachable = namespaceInfo
    ? await isNamespaceReachable(namespaceInfo.baseUrl)
    : false;
  const namespaceKeyStatus = namespaceInfo
    ? readNamespaceKeysStatus(namespaceHome)
    : null;
  const webBuildStale =
    namespaceInfo && namespaceReachable
      ? await isNamespaceWebStale(namespaceInfo)
      : false;

  const prereqErrors = validatePrerequisites({
    namespace,
    namespaceInfo,
    namespaceReachable,
    namespaceKeyStatus,
    webBuildStale,
    hasE2eBin: existsSync(e2eBin),
    hasAgentDeviceBin: existsSync(agentDeviceBin),
    iosSimulator,
    preferredIosUdid:
      process.env.MEMEX_MOBILE_REVIEW_IOS_DEVICE_ID?.trim() ||
      process.env.E2E_MOBILE_DEVICE_ID?.trim(),
    isMacOs: process.platform === "darwin",
    primaryProgramCacheHint: primaryCheckoutProgramCacheHint(),
  });
  if (prereqErrors.length > 0) {
    console.error(
      `Local mobile review (${decision.mode}: ${decision.reason}) cannot start:\n\n` +
        prereqErrors.map((err) => `- ${err}`).join("\n\n"),
    );
    process.exit(1);
  }

  // 6. Build or reuse cached Release app(s), then run E2E sequentially (one device at a time).
  const publishableKeyHash = sha256(namespaceKeyStatus.publishableKey).slice(
    0,
    16,
  );
  const buildKeys = {};
  for (const platform of platforms) {
    const built = await ensureAppBuild({
      repoRoot,
      cacheDir,
      mode: decision.mode,
      namespace,
      platform,
      nativeFingerprint: nativeFingerprints[platform],
      bundleHash,
      baseUrl: namespaceInfo.baseUrl,
      publishableKeyHash,
    });
    buildKeys[platform] = built.buildKey;

    const deviceId =
      platform === "ios" ? iosSimulator.udid : androidTarget.serial;
    const code = await runMobileE2e({
      repoRoot,
      e2eBin,
      agentDeviceBin,
      namespace,
      platform,
      deviceId,
      appPath: built.appPath,
      scenarios: decision.scenarios,
      androidTarget: platform === "android" ? androidTarget : null,
    });
    if (code !== 0) {
      console.error(
        `[local-mobile-review] ${platform} ${decision.mode} mobile E2E failed (exit ${code}).`,
      );
      process.exit(code);
    }
  }

  // 7. Record pass only if inputs did not change during the run.
  const postBundleHash = hashPathspecs(repoRoot, MOBILE_APP_BUNDLE_PATHSPECS);
  const postShareHash = hashPathspecs(
    repoRoot,
    MOBILE_SHARE_RECEPTOR_PATHSPECS,
  );
  if (postBundleHash === bundleHash && postShareHash === shareReceptorHash) {
    const head = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: repoRoot,
      encoding: "utf8",
    }).trim();
    writePassRecord(cacheDir, passKey, {
      mode: decision.mode,
      head,
      baseCommit: base.commit,
      platforms,
      buildKeys,
      finishedAt: new Date().toISOString(),
    });
    log(
      `PASS (${decision.mode}, platforms: ${platforms.join(", ")}, key: ${passKey}).`,
    );
  } else {
    log(
      `PASS (${decision.mode}), but inputs changed during the run so no pass was cached.`,
    );
  }
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  await main();
}
