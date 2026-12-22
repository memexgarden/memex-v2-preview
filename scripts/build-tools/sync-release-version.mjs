/* oxlint-disable no-console */
/* global console, process */

import { access, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  applyReleaseVersionToObsidianManifest,
  getAndroidMobileAppReleaseVersion,
  getAndroidMobileAppVersionCode,
  getChatgptPluginDownloadFileName,
  getChatgptPluginReleaseVersion,
  getClaudePluginReleaseVersion,
  getGrokPluginReleaseVersion,
  getIosMobileAppBuildNumber,
  getIosMobileAppReleaseVersion,
  getObsidianPluginDownloadFileName,
  getObsidianReleaseVersion,
  getSdkReleaseVersion,
  readReleaseVersionConfig,
  repoRoot,
  writeJsonFile,
} from "./release-version.mjs";

const DEFAULT_OBSIDIAN_RELEASE_REPO_DIR = path.join(repoRoot, "obsidian-memex");
const LEGACY_OBSIDIAN_RELEASE_ROOT_ARTIFACTS = [
  "main.js",
  "main.js.map",
  "obsidian.css",
];

function parseCliArgs() {
  const args = process.argv.slice(2);
  const parsed = {
    obsidianReleaseRepoDir: process.env.MEMEX_OBSIDIAN_RELEASE_REPO_DIR ?? null,
  };

  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "--obsidian-release-repo-dir") {
      parsed.obsidianReleaseRepoDir = args[index + 1] ?? null;
      index += 1;
    }
  }

  return parsed;
}

async function fileExists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function updateJsonFile(filePath, updater) {
  const value = JSON.parse(await readFile(filePath, "utf8"));
  const nextValue = updater(value);

  if (JSON.stringify(value) === JSON.stringify(nextValue)) {
    return;
  }

  await writeJsonFile(filePath, nextValue);
}

async function updateTextFile(filePath, updater) {
  const value = await readFile(filePath, "utf8");
  const nextValue = updater(value);

  if (value === nextValue) {
    return;
  }

  await writeFile(filePath, nextValue);
}

async function syncMonorepoFiles(config) {
  const androidMobileAppReleaseVersion =
    getAndroidMobileAppReleaseVersion(config);
  const iosBuildNumber = getIosMobileAppBuildNumber(config);
  const androidVersionCode = getAndroidMobileAppVersionCode(config);
  const grokPluginReleaseVersion = getGrokPluginReleaseVersion(config);

  await updateJsonFile(
    path.join(repoRoot, ".claude-plugin", "marketplace.json"),
    (marketplace) => ({
      ...marketplace,
      plugins: marketplace.plugins.map((plugin) =>
        plugin.name === "memex-garden"
          ? {
              ...plugin,
              version: getClaudePluginReleaseVersion(config),
            }
          : plugin,
      ),
    }),
  );

  await updateJsonFile(
    path.join(
      repoRoot,
      "client",
      "touchpoints",
      "agent-plugins",
      "claude",
      ".claude-plugin",
      "plugin.json",
    ),
    (pluginManifest) => ({
      ...pluginManifest,
      version: getClaudePluginReleaseVersion(config),
    }),
  );

  await updateJsonFile(
    path.join(
      repoRoot,
      "client",
      "touchpoints",
      "agent-plugins",
      "chatgpt",
      ".codex-plugin",
      "plugin.json",
    ),
    (pluginManifest) => ({
      ...pluginManifest,
      version: getChatgptPluginReleaseVersion(config),
    }),
  );

  if (grokPluginReleaseVersion != null) {
    await updateJsonFile(
      path.join(
        repoRoot,
        "client",
        "touchpoints",
        "agent-plugins",
        "grok",
        ".grok-plugin",
        "plugin.json",
      ),
      (pluginManifest) => ({
        ...pluginManifest,
        version: grokPluginReleaseVersion,
      }),
    );
  }

  await updateJsonFile(
    path.join(repoRoot, "client", "touchpoints", "sdk", "package.json"),
    (packageJson) => ({
      ...packageJson,
      version: getSdkReleaseVersion(config),
    }),
  );

  await updateJsonFile(
    path.join(repoRoot, "client", "touchpoints", "mobile", "package.json"),
    (packageJson) => ({
      ...packageJson,
      version: androidMobileAppReleaseVersion,
    }),
  );

  await updateJsonFile(
    path.join(repoRoot, "client", "touchpoints", "mobile", "app.base.json"),
    (appConfig) => ({
      ...appConfig,
      expo: {
        ...appConfig.expo,
        version: androidMobileAppReleaseVersion,
        ios: {
          ...appConfig.expo.ios,
          ...(iosBuildNumber != null ? { buildNumber: iosBuildNumber } : {}),
        },
        android: {
          ...appConfig.expo.android,
          ...(androidVersionCode != null
            ? { versionCode: androidVersionCode }
            : {}),
        },
      },
    }),
  );

  const chatgptDownloadFileName = getChatgptPluginDownloadFileName();
  const obsidianDownloadFileName = getObsidianPluginDownloadFileName();

  await updateTextFile(
    path.join(repoRoot, "docs", "for-agents", "chatgpt-plugin.mdx"),
    (content) =>
      content
        .replace(
          /https:\/\/github\.com\/memexgarden\/(?:memex-codex|memex-chatgpt)\/raw\/main\/(?:memex-garden-codex-plugin(?:-[\d.]+)?|memex-codex|memex-chatgpt)\.zip/g,
          `https://github.com/memexgarden/memex-chatgpt/raw/main/${chatgptDownloadFileName}`,
        )
        .replaceAll("/for-agents/codex-plugin", "/for-agents/chatgpt-plugin"),
  );

  await updateTextFile(
    path.join(repoRoot, "docs", "for-agents", "obsidian-plugin.mdx"),
    (content) =>
      content.replace(
        /https:\/\/github\.com\/memexgarden\/(?:obsidian-memex|memex-obsidian)\/(?:archive\/refs\/heads\/main\.zip|raw\/main\/(?:obsidian-memex(?:-[\d.]+)?|memex-obsidian)\.zip)/g,
        `https://github.com/memexgarden/memex-obsidian/raw/main/${obsidianDownloadFileName}`,
      ),
  );

  await updateTextFile(
    path.join(
      repoRoot,
      "client",
      "touchpoints",
      "agent-plugins",
      "chatgpt",
      "README.md",
    ),
    (content) =>
      content
        .replace(
          /https:\/\/github\.com\/memexgarden\/(?:memex-codex|memex-chatgpt)\/raw\/main\/(?:memex-garden-codex-plugin(?:-[\d.]+)?|memex-codex|memex-chatgpt)\.zip/g,
          `https://github.com/memexgarden/memex-chatgpt/raw/main/${chatgptDownloadFileName}`,
        )
        .replaceAll("/for-agents/codex-plugin", "/for-agents/chatgpt-plugin"),
  );
}

async function syncObsidianReleaseRepo(config, obsidianReleaseRepoDir) {
  if (!obsidianReleaseRepoDir) {
    return;
  }

  const repoDir = path.resolve(obsidianReleaseRepoDir);
  if (!(await fileExists(repoDir))) {
    return;
  }

  const obsidianReleaseVersion = getObsidianReleaseVersion(config);

  const manifestPath = path.join(repoDir, "manifest.json");
  if (await fileExists(manifestPath)) {
    await updateJsonFile(manifestPath, (manifest) =>
      applyReleaseVersionToObsidianManifest(manifest, config),
    );
  }

  const versionsPath = path.join(repoDir, "versions.json");
  if (await fileExists(versionsPath)) {
    await updateJsonFile(versionsPath, (versions) => ({
      ...versions,
      [obsidianReleaseVersion]: config.obsidian.minAppVersion,
    }));
  }

  const packageJsonPath = path.join(repoDir, "package.json");
  if (await fileExists(packageJsonPath)) {
    await updateJsonFile(packageJsonPath, (packageJson) => ({
      ...packageJson,
      version: obsidianReleaseVersion,
    }));
  }

  await Promise.all(
    LEGACY_OBSIDIAN_RELEASE_ROOT_ARTIFACTS.map((relativePath) =>
      rm(path.join(repoDir, relativePath), { force: true }),
    ),
  );
}

async function main() {
  const args = parseCliArgs();
  const config = await readReleaseVersionConfig();
  const obsidianReleaseRepoDir =
    args.obsidianReleaseRepoDir ?? DEFAULT_OBSIDIAN_RELEASE_REPO_DIR;

  await syncMonorepoFiles(config);
  await syncObsidianReleaseRepo(config, obsidianReleaseRepoDir);

  console.log(
    `Synced release version ${config.version} (Mobile app Android ${getAndroidMobileAppReleaseVersion(config)}, Mobile app iOS ${getIosMobileAppReleaseVersion(config)}, Claude plugin ${getClaudePluginReleaseVersion(config)}, ChatGPT plugin ${getChatgptPluginReleaseVersion(config)}${getGrokPluginReleaseVersion(config) ? `, Grok plugin ${getGrokPluginReleaseVersion(config)}` : ""}, SDK ${getSdkReleaseVersion(config)}, Obsidian ${getObsidianReleaseVersion(config)})`,
  );
}

await main();
