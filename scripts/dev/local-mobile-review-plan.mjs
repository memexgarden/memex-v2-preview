// Pure decision, input-hashing, cache, device-selection and prerequisite helpers
// for scripts/dev/local-mobile-review.mjs.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import {
  MOBILE_APP_BUNDLE_PATHSPECS,
  MOBILE_SHARE_RECEPTOR_PATHSPECS,
} from "../deploy/release/mobile-inputs.mjs";
import { mobileRoot, readShell } from "../deploy/release/mobile-closure.mjs";
import { NATIVE_FINGERPRINT_CANDIDATE_PATHSPECS } from "../deploy/release/mobile-fingerprint.mjs";

export const SHARE_SCENARIO_PATH =
  "testing/e2e/mobile/mobile-saved-page/share-url-from-browser.e2e.ts";
export const MOBILE_E2E_PATHSPECS = [
  "testing/e2e/mobile/**",
  "testing/e2e/page-objects/mobile/**",
  "testing/e2e/mobile.config.ts",
  "e2e.mobile.config.ts",
];
export const CACHE_REL_DIR = ".cache/local-mobile-review";

export function sha256(...parts) {
  const hash = createHash("sha256");
  for (const part of parts) {
    hash.update(String(part ?? "\0none\0")).update("\0");
  }
  return hash.digest("hex");
}

function git(repoRoot, args) {
  return execFileSync("git", ["-c", "core.quotePath=false", ...args], {
    cwd: repoRoot,
    encoding: "utf8",
    maxBuffer: 1 << 28,
  });
}

function splitNull(text) {
  return text.split("\0").filter(Boolean);
}

/** Resolves the merge base commit against explicit ref, publish base, or origin/main. */
export function resolveMergeBase(repoRoot, env = process.env, explicitBase) {
  const candidateRef =
    explicitBase ||
    (env.PROJECT_PUBLISH_ROOT === repoRoot ? env.PROJECT_PUBLISH_BASE : "") ||
    env.MEMEX_PUBLISH_BASE ||
    "origin/main";
  const commit = git(repoRoot, [
    "rev-parse",
    "--verify",
    "--quiet",
    `${candidateRef}^{commit}`,
  ]).trim();
  if (!commit) {
    throw new Error(
      `Could not resolve base ref "${candidateRef}". Fetch origin/main or pass --base <ref>.`,
    );
  }
  const mergeBase = git(repoRoot, ["merge-base", "HEAD", commit]).trim();
  return { ref: candidateRef, commit: mergeBase || commit };
}

/** Lists committed, uncommitted, and untracked files changed since `baseCommit`. */
export function listChangedFiles(repoRoot, baseCommit, pathspecs) {
  const diffed = splitNull(
    git(repoRoot, [
      "diff",
      "-z",
      "--name-only",
      "--no-renames",
      baseCommit,
      "--",
      ...pathspecs,
    ]),
  );
  const untracked = splitNull(
    git(repoRoot, [
      "ls-files",
      "-z",
      "--others",
      "--exclude-standard",
      "--",
      ...pathspecs,
    ]),
  );
  return [...new Set([...diffed, ...untracked])].sort();
}

/** Hashes the current working-tree state (tracked + modified + untracked) of pathspecs. */
export function hashPathspecs(repoRoot, pathspecs) {
  const hash = createHash("sha256");
  const staged = git(repoRoot, ["ls-files", "-s", "-z", "--", ...pathspecs]);
  hash.update(staged);
  const changed = splitNull(
    git(repoRoot, [
      "ls-files",
      "-m",
      "-o",
      "--exclude-standard",
      "-z",
      "--",
      ...pathspecs,
    ]),
  );
  for (const file of [...new Set(changed)].sort()) {
    hash.update(`\0file ${file}\0`);
    const abs = path.join(repoRoot, file);
    hash.update(existsSync(abs) ? readFileSync(abs) : "deleted");
  }
  return hash.digest("hex").slice(0, 24);
}

/**
 * Pure decision function for local mobile review:
 * - "full" when mobile bundle inputs or native fingerprint changed
 * - "share-only" when only share-receptor paths changed
 * - "skip" otherwise
 *
 * @param {{
 *   bundleChanged: string[],
 *   nativeChanged: boolean,
 *   nativeChangedPlatforms?: string[],
 *   shareReceptorChanged: string[],
 * }} options
 */
export function decideReviewMode({
  bundleChanged,
  nativeChanged,
  nativeChangedPlatforms = [],
  shareReceptorChanged,
}) {
  if (bundleChanged.length > 0 || nativeChanged) {
    const reasons = [];
    if (nativeChanged) {
      reasons.push(
        `native fingerprint changed (${nativeChangedPlatforms.join(", ") || "native"})`,
      );
    }
    if (bundleChanged.length > 0) {
      reasons.push(`${bundleChanged.length} mobile bundle file(s) changed`);
    }
    return {
      mode: "full",
      reason: reasons.join(" and "),
      scenarios: [],
    };
  }
  if (shareReceptorChanged.length > 0) {
    return {
      mode: "share-only",
      reason: `${shareReceptorChanged.length} share-receptor file(s) changed`,
      scenarios: [SHARE_SCENARIO_PATH],
    };
  }
  return {
    mode: "skip",
    reason: "no mobile app, native, or share-receptor files changed",
    scenarios: [],
  };
}

export function computePassKey({
  mode,
  platforms,
  nativeFingerprints,
  bundleHash,
  shareReceptorHash,
  mobileE2eHash,
  shareScenarioHash,
}) {
  const platformKey = [...platforms].sort().join(",");
  if (mode === "full") {
    return sha256(
      "v1",
      "full",
      platformKey,
      nativeFingerprints?.ios ?? "",
      nativeFingerprints?.android ?? "",
      bundleHash,
      shareReceptorHash,
      mobileE2eHash,
    ).slice(0, 24);
  }
  return sha256(
    "v1",
    "share-only",
    platformKey,
    nativeFingerprints?.ios ?? "",
    nativeFingerprints?.android ?? "",
    bundleHash,
    shareReceptorHash,
    shareScenarioHash,
  ).slice(0, 24);
}

/** Computes the build cache key for one platform's Release E2E app artifact. */
export function computeBuildKey({
  platform,
  nativeFingerprint,
  bundleHash,
  baseUrl,
  publishableKeyHash,
}) {
  return sha256(
    "v1",
    platform,
    nativeFingerprint ?? "",
    bundleHash,
    baseUrl,
    publishableKeyHash,
  ).slice(0, 24);
}

export function readPassCache(cacheDir) {
  const file = path.join(cacheDir, "passed.json");
  if (!existsSync(file)) return { passes: {} };
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    return { passes: parsed?.passes ?? {} };
  } catch {
    return { passes: {} };
  }
}

export function writePassRecord(cacheDir, passKey, record) {
  mkdirSync(cacheDir, { recursive: true });
  const current = readPassCache(cacheDir);
  current.passes[passKey] = { ...record, passKey, passed: true };
  writeFileSync(
    path.join(cacheDir, "passed.json"),
    `${JSON.stringify(current, null, 2)}\n`,
  );
}

export function appBinaryName(platform) {
  return platform === "ios" ? "Memex.app" : "memex.apk";
}

/**
 * Finds a cached app build under `<cacheDir>/builds/<platform>/`.
 * - exactKey: return only that exact buildKey if its binary exists
 * - otherwise (share-only): return the newest cached build matching baseUrl + publishableKeyHash
 *
 * @param {{
 *   cacheDir: string,
 *   platform: string,
 *   exactKey?: string,
 *   baseUrl?: string,
 *   publishableKeyHash?: string,
 * }} options
 */
export function findCachedBuild({
  cacheDir,
  platform,
  exactKey,
  baseUrl,
  publishableKeyHash,
}) {
  const platformDir = path.join(cacheDir, "builds", platform);
  if (!existsSync(platformDir)) return null;
  const binaryName = appBinaryName(platform);

  if (exactKey) {
    const entryDir = path.join(platformDir, exactKey);
    const appPath = path.join(entryDir, binaryName);
    const metaPath = path.join(entryDir, "metadata.json");
    if (existsSync(appPath) && existsSync(metaPath)) {
      const meta = JSON.parse(readFileSync(metaPath, "utf8"));
      return { ...meta, appPath };
    }
    return null;
  }

  let newest = null;
  for (const entry of readdirSync(platformDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const entryDir = path.join(platformDir, entry.name);
    const metaPath = path.join(entryDir, "metadata.json");
    const appPath = path.join(entryDir, binaryName);
    if (!existsSync(metaPath) || !existsSync(appPath)) continue;
    try {
      const meta = JSON.parse(readFileSync(metaPath, "utf8"));
      if (
        meta.baseUrl !== baseUrl ||
        meta.publishableKeyHash !== publishableKeyHash
      ) {
        continue;
      }
      if (!newest || (meta.builtAt ?? "") > (newest.builtAt ?? "")) {
        newest = { ...meta, appPath };
      }
    } catch {
      continue;
    }
  }
  return newest;
}

function parseRuntimeVersion(runtimeKey) {
  const match = /iOS-(\d+)-(\d+)/i.exec(runtimeKey);
  if (!match) return [0, 0];
  return [Number(match[1]), Number(match[2])];
}

/** iPhone simulators in order of preference: the newest iOS runtime first. */
export function iosCandidates(simctlJson, preferredUdid) {
  const entries = [];
  for (const [runtime, devices] of Object.entries(simctlJson?.devices ?? {})) {
    if (!runtime.toLowerCase().includes("ios")) continue;
    const [major, minor] = parseRuntimeVersion(runtime);
    for (const device of devices ?? []) {
      if (!device.isAvailable) continue;
      entries.push({ ...device, runtime, major, minor });
    }
  }
  if (preferredUdid) return entries.filter((d) => d.udid === preferredUdid);
  return entries
    .filter((d) => d.name.includes("iPhone"))
    .sort((a, b) => b.major - a.major || b.minor - a.minor);
}

// adb finds emulators on the even ports from 5554 to 5584. The first two are
// the defaults of Android Studio and other tools.
export function androidPortCandidates() {
  return Array.from({ length: 14 }, (_, index) => 5558 + index * 2);
}

/**
 * Picks the AVD to boot. One without the Play Store, because a Play image
 * updates its apps after a cold boot. `lockedAvds` run in an emulator that
 * does not share them (see `emulatorArgs`).
 *
 * @param {{ avds: string[], lockedAvds?: string[], preferredAvd?: string }} options
 */
export function selectAndroidAvd({ avds, lockedAvds = [], preferredAvd }) {
  if (avds.length === 0) return null;
  const usable = avds.filter((name) => !/play/i.test(name));
  const wanted =
    preferredAvd && avds.includes(preferredAvd)
      ? [preferredAvd]
      : usable.length > 0
        ? usable
        : avds;
  const avd = wanted.find((name) => !lockedAvds.includes(name));
  if (!avd) {
    throw new Error(
      `Another program runs ${wanted.join(" and ")}, so this review cannot start an emulator. Stop one, or create another AVD.`,
    );
  }
  return avd;
}

/** A deleted shared file counts while the app still imports it. */
export function filesInMobileApp(files, { files: closure, missing }) {
  const shared = new Set(closure);
  return files.filter(
    (file) =>
      file.startsWith(`${mobileRoot}/`) ||
      shared.has(file) ||
      missing.has(file),
  );
}

/** Pathspecs of what the app bundle reads, without unrelated shared code. */
export function mobileBundlePathspecs(closure) {
  return [
    ...MOBILE_APP_BUNDLE_PATHSPECS.filter(
      (spec) => spec.startsWith(`${mobileRoot}/`) || spec.startsWith(":("),
    ),
    ...closure,
  ];
}

/**
 * The changed files that can make the mobile review build an app and start a
 * simulator. It computes no fingerprint, so a native input counts even when the
 * review later finds the same fingerprint.
 */
export function mobileReviewInputs(repoRoot, baseCommit) {
  if (!existsSync(path.join(repoRoot, mobileRoot))) {
    return [];
  }
  const changed = (pathspecs) =>
    listChangedFiles(repoRoot, baseCommit, pathspecs);
  return [
    ...new Set([
      ...filesInMobileApp(
        changed(MOBILE_APP_BUNDLE_PATHSPECS),
        readShell(repoRoot),
      ),
      ...changed(MOBILE_SHARE_RECEPTOR_PATHSPECS),
      ...changed(NATIVE_FINGERPRINT_CANDIDATE_PATHSPECS),
    ]),
  ].sort();
}

function extractEnvValue(text, key) {
  return new RegExp(`^${key}=(.*)$`, "m")
    .exec(text)?.[1]
    ?.trim()
    .replace(/^(['"])(.*)\1$/, "$2");
}

export function readNamespaceKeysStatus(namespaceHome) {
  const providerKeysPath = path.join(namespaceHome, "provider-keys.env");
  const envPath = path.join(namespaceHome, ".env");
  const combined =
    (existsSync(providerKeysPath)
      ? readFileSync(providerKeysPath, "utf8")
      : "") +
    "\n" +
    (existsSync(envPath) ? readFileSync(envPath, "utf8") : "");
  const missing = [];
  if (!extractEnvValue(combined, "STRIPE_SECRET_KEY")) {
    missing.push("STRIPE_SECRET_KEY");
  }
  if (!extractEnvValue(combined, "OPENROUTER_API_KEY")) {
    missing.push("OPENROUTER_API_KEY");
  }
  const publishableKey = extractEnvValue(combined, "MEMEX_PUBLISHABLE_KEY");
  return { missing, publishableKey };
}

/**
 * Validates prerequisites needed before running mobile E2E tests and returns a
 * list of human-actionable error messages (empty when everything is ready).
 *
 * @param {{
 *   namespace: string,
 *   namespaceInfo: { baseUrl: string, portOffset?: number } | null,
 *   namespaceReachable: boolean,
 *   namespaceKeyStatus: { missing: string[], publishableKey?: string } | null,
 *   webBuildStale: boolean,
 *   hasE2eBin: boolean,
 *   hasAgentDeviceBin: boolean,
 *   hasIosSimulator: boolean,
 *   preferredIosUdid?: string,
 *   isMacOs: boolean,
 *   primaryProgramCacheHint?: string,
 * }} options
 */
export function validatePrerequisites({
  namespace,
  namespaceInfo,
  namespaceReachable,
  namespaceKeyStatus,
  webBuildStale,
  hasE2eBin,
  hasAgentDeviceBin,
  hasIosSimulator,
  preferredIosUdid,
  isMacOs,
  primaryProgramCacheHint,
}) {
  const errors = [];
  if (!hasE2eBin || !hasAgentDeviceBin) {
    errors.push(
      "Missing E2E runner binaries (node_modules/.bin/e2e or node_modules/.bin/agent-device). Run `pnpm install`.",
    );
  }
  if (!isMacOs) {
    errors.push(
      "Local mobile review requires macOS with Xcode iOS Simulator support.",
    );
  } else if (!hasIosSimulator) {
    errors.push(
      preferredIosUdid
        ? `No available iOS simulator with UDID ${preferredIosUdid}. Check \`xcrun simctl list devices available\` or unset E2E_MOBILE_DEVICE_ID.`
        : "No available iPhone simulator found. Install an iOS Simulator runtime in Xcode (Settings -> Components) or create one with `xcrun simctl create`.",
    );
  }
  const cacheFlag = primaryProgramCacheHint
    ? ` --cache-dir ${primaryProgramCacheHint}`
    : "";
  if (!namespaceInfo) {
    errors.push(
      `Isolated E2E namespace "${namespace}" does not exist (.cache/e2e/${namespace}/namespace.json is missing).\n` +
        `  Start one with:\n` +
        `    pnpm run e2e:ns up ${namespace} --port-offset 1200${cacheFlag}\n` +
        `  (Or set MEMEX_MOBILE_REVIEW_NAMESPACE=<ns> to an existing running E2E namespace; never use the developer stack from \`pnpm run memex:dev\`.)`,
    );
  } else {
    if (!namespaceReachable) {
      errors.push(
        `Isolated E2E namespace "${namespace}" is not running (${namespaceInfo.baseUrl}/runtime-config.js did not respond).\n` +
          `  Start it with:\n` +
          `    pnpm run e2e:ns up ${namespace} --port-offset ${namespaceInfo.portOffset ?? 1200}`,
      );
    }
    if (namespaceKeyStatus?.missing?.length) {
      errors.push(
        `E2E namespace "${namespace}" is missing ${namespaceKeyStatus.missing.join(", ")} in .cache/e2e/${namespace}/provider-keys.env.\n` +
          `  Add test keys and restart the namespace:\n` +
          `    grep '^STRIPE_SECRET_KEY=' server/.env.local >> .cache/e2e/${namespace}/provider-keys.env\n` +
          `    grep '^OPENROUTER_API_KEY=' server/.env.external-apis.local >> .cache/e2e/${namespace}/provider-keys.env\n` +
          `    pnpm run e2e:ns down ${namespace} && pnpm run e2e:ns up ${namespace} --port-offset ${namespaceInfo.portOffset ?? 1200}`,
      );
    }
    if (!namespaceKeyStatus?.publishableKey) {
      errors.push(
        `E2E namespace "${namespace}" has no MEMEX_PUBLISHABLE_KEY in .cache/e2e/${namespace}/.env. Recreate it with \`pnpm run e2e:ns up ${namespace} --port-offset ${namespaceInfo.portOffset ?? 1200}\`.`,
      );
    }
    if (webBuildStale) {
      errors.push(
        `E2E namespace "${namespace}" is serving an older web build than your working tree.\n` +
          `  Update it before running mobile review:\n` +
          `    pnpm run e2e:ns build --web && pnpm run e2e:ns refresh ${namespace}`,
      );
    }
  }
  return errors;
}

export { MOBILE_APP_BUNDLE_PATHSPECS, MOBILE_SHARE_RECEPTOR_PATHSPECS };
