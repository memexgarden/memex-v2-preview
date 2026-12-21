/* oxlint-disable no-console */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  COMPONENT_NAMES,
  computeStagingStateInputsWithIndex,
  hashSpec,
  withRefIndex,
} from "../staging-components.mjs";
import { MOBILE_APP_BUNDLE_PATHSPECS } from "./mobile-inputs.mjs";

const defaultRepoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);

const MOBILE_FINGERPRINT_ARCHIVE_PATHS = [
  "client/touchpoints/mobile",
  "config",
  "scripts/build-tools",
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
];

export const TARGET_SPECS = {
  backendExtra: {
    paths: [
      "server/services/cloudflare",
      "server/services/railway",
      ":(exclude)server/services/railway/staging/export.sh",
      ":(exclude)server/services/railway/search-speed",
      ":(exclude)server/services/railway/auth/node_modules",
      ":(exclude)server/services/railway/storage-gateway/node_modules",
      "scripts/build-tools/finalize-hosted-app-web.ts",
      "scripts/build-tools/build-website-seo.ts",
      "scripts/build-tools/website-seo-utils.ts",
      "scripts/build-tools/website-images.ts",
      "scripts/build-tools/tsconfig.website-seo.json",
    ],
    packageFields: ["package.json"],
    envNames: [],
    envPrefixes: [],
  },
  "mobile-ota-ios": {
    paths: [
      ...MOBILE_APP_BUNDLE_PATHSPECS,
      ":(exclude,glob)**/*.android.*",
    ],
    packageFields: ["package.json", "client/touchpoints/mobile/package.json"],
    envNames: [],
    envPrefixes: ["EXPO_PUBLIC_"],
  },
  "mobile-ota-android": {
    paths: [
      ...MOBILE_APP_BUNDLE_PATHSPECS,
      ":(exclude,glob)**/*.ios.*",
    ],
    packageFields: ["package.json", "client/touchpoints/mobile/package.json"],
    envNames: [],
    envPrefixes: ["EXPO_PUBLIC_"],
  },
  extension: {
    paths: [
      "client/touchpoints/extension",
      "client/src",
      "client/build-config",
      ":(exclude)client/build-config/obsidian",
      ":(exclude)client/build-config/web",
      ":(exclude)client/build-config/in-page-runtimes",
      ":(exclude)client/build-config/dev",
      "client/tsconfig.json",
      "public/files/fonts",
      "public/files/icons",
      "common",
      "config",
      "patches",
      "pnpm-lock.yaml",
      "pnpm-workspace.yaml",
      "tsconfig.json",
      "tsconfig.base.json",
      "scripts/build-tools/package-extension-production.mjs",
      "scripts/build-tools/release-version.mjs",
      "scripts/build-tools/run-pnpm-scripts-parallel.mjs",
    ],
    packageFields: ["package.json", "client/package.json"],
    envNames: [
      "MEMEX_DISABLE_SENTRY",
      "MEMEX_INCLUDE_TEST_IDS",
      "MEMEX_PUBLIC_ORIGIN",
    ],
    envPrefixes: ["VITE_"],
  },
  obsidian: {
    paths: [
      "client/touchpoints/obsidian",
      "client/src",
      "client/build-config",
      ":(exclude)client/build-config/extension",
      ":(exclude)client/build-config/web",
      ":(exclude)client/build-config/in-page-runtimes",
      ":(exclude)client/build-config/dev",
      "client/tsconfig.json",
      "public/files/fonts",
      "common",
      "config",
      "patches",
      "pnpm-lock.yaml",
      "pnpm-workspace.yaml",
      "tsconfig.json",
      "tsconfig.base.json",
      "scripts/build-tools/package-obsidian-plugin-download.sh",
      "scripts/build-tools/release-version.mjs",
    ],
    packageFields: ["package.json", "client/package.json"],
    envNames: ["MEMEX_DISABLE_SENTRY"],
    envPrefixes: ["VITE_"],
  },
  sdk: {
    paths: [
      "client/touchpoints/sdk",
      "tsconfig.json",
      "tsconfig.base.json",
      "pnpm-lock.yaml",
      "pnpm-workspace.yaml",
    ],
    packageFields: ["package.json", "client/touchpoints/sdk/package.json"],
    envNames: [],
    envPrefixes: [],
  },
  "plugin-claude": {
    paths: [
      "client/touchpoints/agent-plugins/claude",
      "client/touchpoints/agent-plugins/source",
      ":(exclude)client/touchpoints/agent-plugins/source/adapters/openai-codex",
      ":(exclude)client/touchpoints/agent-plugins/source/adapters/chatgpt",
      ":(exclude)client/touchpoints/agent-plugins/source/adapters/grok-build",
      ":(exclude)client/touchpoints/agent-plugins/source/adapters/grok-bot",
      ".claude-plugin/marketplace.json",
      "scripts/build-tools/sync-memex-agent-plugin.mjs",
      "scripts/build-tools/package-claude-plugin-download.sh",
      "scripts/build-tools/release-version.mjs",
    ],
    packageFields: [],
    envNames: [],
    envPrefixes: [],
  },
  "plugin-chatgpt": {
    paths: [
      "client/touchpoints/agent-plugins/chatgpt",
      "client/touchpoints/agent-plugins/codex",
      "client/touchpoints/agent-plugins/source",
      ":(exclude)client/touchpoints/agent-plugins/source/adapters/claude-code",
      ":(exclude)client/touchpoints/agent-plugins/source/adapters/grok-build",
      ":(exclude)client/touchpoints/agent-plugins/source/adapters/grok-bot",
      ".agents/plugins/marketplace.json",
      "scripts/build-tools/sync-memex-agent-plugin.mjs",
      "scripts/build-tools/package-chatgpt-plugin-download.sh",
      "scripts/build-tools/package-codex-plugin-download.sh",
      "scripts/build-tools/release-version.mjs",
    ],
    packageFields: [],
    envNames: [],
    envPrefixes: [],
  },
  "plugin-grok": {
    paths: [
      "client/touchpoints/agent-plugins/grok",
      "client/touchpoints/agent-plugins/grok-bot",
      "client/touchpoints/agent-plugins/source",
      ":(exclude)client/touchpoints/agent-plugins/source/adapters/claude-code",
      ":(exclude)client/touchpoints/agent-plugins/source/adapters/openai-codex",
      ":(exclude)client/touchpoints/agent-plugins/source/adapters/chatgpt",
      "scripts/build-tools/sync-memex-agent-plugin.mjs",
      "scripts/build-tools/package-agent-adapter-download.sh",
      "scripts/build-tools/release-version.mjs",
    ],
    packageFields: [],
    envNames: [],
    envPrefixes: [],
  },
};

function git(repoRoot, args) {
  return execFileSync("git", args, {
    cwd: repoRoot,
    encoding: "utf8",
    maxBuffer: 128 * 1024 * 1024,
  });
}

function loadExpoFingerprint(repoRoot) {
  const mobilePkgUrl = pathToFileURL(
    path.join(repoRoot, "client/touchpoints/mobile/package.json"),
  );
  const mobileRequire = createRequire(mobilePkgUrl);
  try {
    return mobileRequire("@expo/fingerprint");
  } catch {
    const expoUpdatesPkg = mobileRequire.resolve("expo-updates/package.json");
    const expoUpdatesRequire = createRequire(expoUpdatesPkg);
    return expoUpdatesRequire("@expo/fingerprint");
  }
}

function isCleanForMobileFingerprint(repoRoot, commit) {
  const head = git(repoRoot, ["rev-parse", "HEAD"]).trim();
  if (head !== commit) return false;
  const status = git(repoRoot, [
    "status",
    "--porcelain",
    "--",
    ...MOBILE_FINGERPRINT_ARCHIVE_PATHS,
  ]);
  return status.trim() === "";
}

async function computeMobileNativeFingerprints(repoRoot, commit) {
  const { createFingerprintAsync } = loadExpoFingerprint(repoRoot);

  const hashInRoot = async (rootDir) => {
    const mobileRoot = path.join(rootDir, "client/touchpoints/mobile");
    // Pass only `platforms` so options come solely from fingerprint.config.js.
    const ios = await createFingerprintAsync(mobileRoot, {
      platforms: ["ios"],
    });
    const android = await createFingerprintAsync(mobileRoot, {
      platforms: ["android"],
    });
    return {
      "mobile-native-ios": ios.hash,
      "mobile-native-android": android.hash,
    };
  };

  if (!commit || isCleanForMobileFingerprint(repoRoot, commit)) {
    return hashInRoot(repoRoot);
  }

  // @expo/fingerprint computes relative paths using realpath; resolve macOS /var -> /private/var.
  const scratchDir = realpathSync(
    await mkdtemp(path.join(tmpdir(), "release-mobile-fp-")),
  );
  const tarFile = path.join(scratchDir, "snapshot.tar");
  const extractDir = path.join(scratchDir, "repo");
  try {
    const existingPaths = MOBILE_FINGERPRINT_ARCHIVE_PATHS.filter(
      (entry) =>
        git(repoRoot, ["ls-tree", "--name-only", commit, "--", entry]).trim()
          .length > 0,
    );
    execFileSync(
      "git",
      ["archive", "--format=tar", "--output", tarFile, commit, "--", ...existingPaths],
      { cwd: repoRoot },
    );
    await mkdir(extractDir, { recursive: true });
    execFileSync("tar", ["-xf", tarFile, "-C", extractDir]);
    await symlink(
      path.join(repoRoot, "node_modules"),
      path.join(extractDir, "node_modules"),
    );
    const mobileNodeModules = path.join(
      repoRoot,
      "client/touchpoints/mobile/node_modules",
    );
    if (existsSync(mobileNodeModules)) {
      await symlink(
        mobileNodeModules,
        path.join(extractDir, "client/touchpoints/mobile/node_modules"),
      );
    }
    return await hashInRoot(extractDir);
  } finally {
    await rm(scratchDir, { recursive: true, force: true });
  }
}

export function combineBackendHashes(stagingInputs, backendExtraHash) {
  const hash = createHash("sha256");
  for (const name of COMPONENT_NAMES) {
    hash.update(`${name}=${stagingInputs.componentHashes[name]}\0`);
  }
  hash.update(`infra=${stagingInputs.infraHash}\0`);
  hash.update(`backendExtra=${backendExtraHash}\0`);
  return hash.digest("hex");
}

export async function computeReleaseTargetHashes({
  repoRoot = defaultRepoRoot,
  ref = null,
} = {}) {
  return withRefIndex({ repoRoot, ref }, async ({ commit, indexFile }) => {
    const options = { ref: commit, indexFile };
    const [
      stagingInputs,
      backendExtraHash,
      mobileOtaIos,
      mobileOtaAndroid,
      extension,
      obsidian,
      sdk,
      pluginClaude,
      pluginChatgpt,
      pluginGrok,
    ] = await Promise.all([
      computeStagingStateInputsWithIndex(repoRoot, options),
      hashSpec(repoRoot, "backendExtra", TARGET_SPECS.backendExtra, options),
      hashSpec(
        repoRoot,
        "mobile-ota-ios",
        TARGET_SPECS["mobile-ota-ios"],
        options,
      ),
      hashSpec(
        repoRoot,
        "mobile-ota-android",
        TARGET_SPECS["mobile-ota-android"],
        options,
      ),
      hashSpec(repoRoot, "extension", TARGET_SPECS.extension, options),
      hashSpec(repoRoot, "obsidian", TARGET_SPECS.obsidian, options),
      hashSpec(repoRoot, "sdk", TARGET_SPECS.sdk, options),
      hashSpec(repoRoot, "plugin-claude", TARGET_SPECS["plugin-claude"], options),
      hashSpec(
        repoRoot,
        "plugin-chatgpt",
        TARGET_SPECS["plugin-chatgpt"],
        options,
      ),
      hashSpec(repoRoot, "plugin-grok", TARGET_SPECS["plugin-grok"], options),
    ]);

    const mobileNative = await computeMobileNativeFingerprints(
      repoRoot,
      commit,
    );

    return {
      backend: combineBackendHashes(stagingInputs, backendExtraHash),
      "mobile-ota-ios": mobileOtaIos,
      "mobile-ota-android": mobileOtaAndroid,
      "mobile-native-ios": mobileNative["mobile-native-ios"],
      "mobile-native-android": mobileNative["mobile-native-android"],
      extension,
      obsidian,
      sdk,
      "plugin-claude": pluginClaude,
      "plugin-chatgpt": pluginChatgpt,
      "plugin-grok": pluginGrok,
    };
  });
}

function parseCliArgs(argv) {
  let ref = null;
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--ref") {
      ref = argv[index + 1] ?? null;
      if (!ref) {
        throw new Error("Missing value for --ref");
      }
      index += 1;
    } else if (argv[index] === "--help" || argv[index] === "-h") {
      console.error("Usage: node scripts/deploy/release/target-hashes.mjs [--ref <sha>]");
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${argv[index]}`);
    }
  }
  return { ref };
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const { ref } = parseCliArgs(process.argv.slice(2));
  const hashes = await computeReleaseTargetHashes({ ref });
  console.log(JSON.stringify(hashes, null, 2));
}
