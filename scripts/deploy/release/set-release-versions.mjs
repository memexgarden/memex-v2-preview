/* oxlint-disable no-console */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertReleaseVersionConfig,
  repoRoot,
} from "../../build-tools/release-version.mjs";

const CHROME_MAX_PART = 65535;
const ANDROID_MAX_VERSION_CODE = 2_100_000_000;
const SEMVER_DAY_STRIDE = 10_000;

export const VERSIONED_TARGET_IDS = [
  "extension",
  "mobile-native-ios",
  "mobile-native-android",
  "obsidian",
  "sdk",
  "plugin-claude",
  "plugin-chatgpt",
  "plugin-grok",
];

const VERSIONED_TARGET_SET = new Set(VERSIONED_TARGET_IDS);

function parsePositiveInteger(raw, label) {
  const value = typeof raw === "number" ? raw : Number(String(raw ?? "").trim());
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${label} must be a positive integer, received "${raw ?? ""}"`);
  }
  return value;
}

function parseUtcDate(input) {
  const date = input instanceof Date ? input : new Date(input ?? Date.now());
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid UTC date: "${input}"`);
  }
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

function parseNumericParts(version) {
  if (typeof version !== "string" || version.trim() === "") {
    return null;
  }
  const core = version.split("-")[0].split("+")[0];
  const parts = core.split(".").map((part) => Number(part));
  if (parts.some((part) => !Number.isInteger(part) || part < 0)) {
    return null;
  }
  return parts;
}

export function compareDotVersions(a, b) {
  const left = Array.isArray(a) ? a : (parseNumericParts(a) ?? []);
  const right = Array.isArray(b) ? b : (parseNumericParts(b) ?? []);
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const l = left[index] ?? 0;
    const r = right[index] ?? 0;
    if (l !== r) return l < r ? -1 : 1;
  }
  return 0;
}

function computeChromeVersion({ year, month, day, runNumber, currentVersion }) {
  let parts = [year, month, day, runNumber];
  const currentParts = parseNumericParts(currentVersion);
  if (currentParts && compareDotVersions(parts, currentParts) <= 0) {
    parts = [
      currentParts[0] ?? year,
      currentParts[1] ?? month,
      currentParts[2] ?? day,
      (currentParts[3] ?? 0) + runNumber,
    ];
  }
  if (parts.some((part) => part < 0 || part > CHROME_MAX_PART)) {
    throw new Error(
      `Chrome extension version "${parts.join(".")}" exceeds Chrome Web Store part limit (${CHROME_MAX_PART})`,
    );
  }
  return parts.join(".");
}

function computeDateMarketingVersion({ year, month, day, currentVersion }) {
  const candidate = [year, month, day];
  const currentParts = parseNumericParts(currentVersion);
  if (currentParts && compareDotVersions(candidate, currentParts) < 0) {
    return [
      currentParts[0] ?? year,
      currentParts[1] ?? month,
      currentParts[2] ?? day,
    ].join(".");
  }
  return candidate.join(".");
}

function computeSemverVersion({ year, month, day, runNumber, currentVersion }) {
  let parts = [year, month, day * SEMVER_DAY_STRIDE + runNumber];
  const currentParts = parseNumericParts(currentVersion);
  if (currentParts && compareDotVersions(parts, currentParts) <= 0) {
    parts = [
      currentParts[0] ?? year,
      currentParts[1] ?? month,
      (currentParts[2] ?? 0) + runNumber,
    ];
  }
  return `${parts[0]}.${parts[1]}.${parts[2]}`;
}

export function parseVersionTargets(rawTargets) {
  const list =
    typeof rawTargets === "string"
      ? rawTargets.split(",")
      : Array.isArray(rawTargets)
        ? rawTargets
        : [];
  const targets = [];
  const seen = new Set();
  for (const item of list) {
    const targetId = String(item).trim();
    if (!targetId) continue;
    if (!VERSIONED_TARGET_SET.has(targetId)) {
      throw new Error(
        `Target "${targetId}" does not use config/release-version.json store versions. Expected one of: ${VERSIONED_TARGET_IDS.join(", ")}`,
      );
    }
    if (!seen.has(targetId)) {
      seen.add(targetId);
      targets.push(targetId);
    }
  }
  if (targets.length === 0) {
    throw new Error("At least one target must be passed via --targets <id,id>");
  }
  return targets;
}

export function applyReleaseVersions({
  config,
  targets,
  runNumber,
  date = new Date(),
}) {
  const normalizedRunNumber = parsePositiveInteger(
    runNumber,
    "GITHUB_RUN_NUMBER",
  );
  const { year, month, day } = parseUtcDate(date);
  const targetList = parseVersionTargets(targets);
  const nextConfig = structuredClone(config);
  const versions = {};

  for (const targetId of targetList) {
    if (targetId === "extension") {
      const version = computeChromeVersion({
        year,
        month,
        day,
        runNumber: normalizedRunNumber,
        currentVersion: nextConfig.version,
      });
      nextConfig.version = version;
      versions[targetId] = version;
      continue;
    }

    if (targetId === "mobile-native-ios") {
      nextConfig.mobileApp = nextConfig.mobileApp ?? {};
      nextConfig.mobileApp.ios = nextConfig.mobileApp.ios ?? {};
      const marketingVersion = computeDateMarketingVersion({
        year,
        month,
        day,
        currentVersion: nextConfig.mobileApp.ios.version,
      });
      const baseBuild = Number(nextConfig.mobileApp.ios.buildNumber ?? 0);
      if (!Number.isInteger(baseBuild) || baseBuild < 0) {
        throw new Error(
          `Invalid existing iOS buildNumber: "${nextConfig.mobileApp.ios.buildNumber}"`,
        );
      }
      const buildNumber = String(baseBuild + normalizedRunNumber);
      nextConfig.mobileApp.ios.version = marketingVersion;
      nextConfig.mobileApp.ios.buildNumber = buildNumber;
      versions[targetId] = `${marketingVersion}+${buildNumber}`;
      continue;
    }

    if (targetId === "mobile-native-android") {
      nextConfig.mobileApp = nextConfig.mobileApp ?? {};
      nextConfig.mobileApp.android = nextConfig.mobileApp.android ?? {};
      const versionName = computeDateMarketingVersion({
        year,
        month,
        day,
        currentVersion: nextConfig.mobileApp.android.version,
      });
      const baseCode = Number(nextConfig.mobileApp.android.versionCode ?? 0);
      if (!Number.isInteger(baseCode) || baseCode < 0) {
        throw new Error(
          `Invalid existing Android versionCode: "${nextConfig.mobileApp.android.versionCode}"`,
        );
      }
      const versionCode = baseCode + normalizedRunNumber;
      if (versionCode > ANDROID_MAX_VERSION_CODE) {
        throw new Error(
          `Android versionCode ${versionCode} exceeds Google Play limit (${ANDROID_MAX_VERSION_CODE})`,
        );
      }
      nextConfig.mobileApp.android.version = versionName;
      nextConfig.mobileApp.android.versionCode = versionCode;
      versions[targetId] = `${versionName}+${versionCode}`;
      continue;
    }

    if (targetId === "obsidian") {
      nextConfig.obsidian = nextConfig.obsidian ?? {};
      const version = computeSemverVersion({
        year,
        month,
        day,
        runNumber: normalizedRunNumber,
        currentVersion: nextConfig.obsidian.version,
      });
      nextConfig.obsidian.version = version;
      versions[targetId] = version;
      continue;
    }

    if (targetId === "sdk") {
      nextConfig.sdk = nextConfig.sdk ?? {};
      const version = computeSemverVersion({
        year,
        month,
        day,
        runNumber: normalizedRunNumber,
        currentVersion: nextConfig.sdk.version,
      });
      nextConfig.sdk.version = version;
      versions[targetId] = version;
      continue;
    }

    if (targetId === "plugin-claude") {
      nextConfig.claudePlugin = nextConfig.claudePlugin ?? {};
      const version = computeSemverVersion({
        year,
        month,
        day,
        runNumber: normalizedRunNumber,
        currentVersion: nextConfig.claudePlugin.version,
      });
      nextConfig.claudePlugin.version = version;
      versions[targetId] = version;
      continue;
    }

    if (targetId === "plugin-chatgpt") {
      nextConfig.chatgptPlugin = nextConfig.chatgptPlugin ?? {};
      const version = computeSemverVersion({
        year,
        month,
        day,
        runNumber: normalizedRunNumber,
        currentVersion: nextConfig.chatgptPlugin.version,
      });
      nextConfig.chatgptPlugin.version = version;
      versions[targetId] = version;
      continue;
    }

    if (targetId === "plugin-grok") {
      nextConfig.grokPlugin = nextConfig.grokPlugin ?? {};
      const version = computeSemverVersion({
        year,
        month,
        day,
        runNumber: normalizedRunNumber,
        currentVersion: nextConfig.grokPlugin.version,
      });
      nextConfig.grokPlugin.version = version;
      versions[targetId] = version;
    }
  }

  assertReleaseVersionConfig(nextConfig);
  return { nextConfig, versions };
}

export async function setReleaseVersionsOnDisk({
  configPath = path.join(repoRoot, "config", "release-version.json"),
  targets,
  runNumber = process.env.GITHUB_RUN_NUMBER,
  date = new Date(),
}) {
  const currentConfig = JSON.parse(await readFile(configPath, "utf8"));
  const { nextConfig, versions } = applyReleaseVersions({
    config: currentConfig,
    targets,
    runNumber,
    date,
  });
  await writeFile(configPath, `${JSON.stringify(nextConfig, null, 2)}\n`);
  return versions;
}

function parseCliArgs(argv) {
  const parsed = {
    targets: null,
    configPath: path.join(repoRoot, "config", "release-version.json"),
    runNumber: process.env.GITHUB_RUN_NUMBER ?? null,
    date: null,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--targets") {
      parsed.targets = argv[++index] ?? null;
    } else if (arg === "--config") {
      parsed.configPath = path.resolve(argv[++index] ?? "");
    } else if (arg === "--run-number") {
      parsed.runNumber = argv[++index] ?? null;
    } else if (arg === "--date") {
      parsed.date = argv[++index] ?? null;
    } else if (arg === "--help" || arg === "-h") {
      console.error(
        "Usage: node scripts/deploy/release/set-release-versions.mjs --targets <id,id> [--config <path>] [--run-number <n>] [--date <ISO>]",
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return parsed;
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const args = parseCliArgs(process.argv.slice(2));
  const versions = await setReleaseVersionsOnDisk({
    configPath: args.configPath,
    targets: args.targets,
    runNumber: args.runNumber,
    date: args.date ? new Date(args.date) : new Date(),
  });
  console.log(JSON.stringify(versions, null, 2));
}
