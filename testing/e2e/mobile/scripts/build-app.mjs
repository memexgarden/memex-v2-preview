#!/usr/bin/env node
// Builds a Release simulator app (iOS) or emulator APK (Android) of the Memex
// mobile shell that opens one E2E namespace stack.
//
// The namespace's public origin and publishable key are baked in as the app's
// default instance, so the first launch talks only to the isolated stack and
// never to the developer's default ports. A Release build bundles its
// JavaScript, so no Metro server runs during tests.
//
// Usage: node testing/e2e/mobile/scripts/build-app.mjs <namespace> [ios|android] [--jobs N]
// Output: .cache/e2e/<namespace>-app/<platform>/
//
// iOS builds use their own Xcode DerivedData folder per namespace
// (.cache/e2e/<namespace>-app/ios-derived-data), so builds for two namespaces
// can run at once, and never clean it (Expo's default keeps the build cache):
// a warm rebuild compiles only what changed. Xcode jobs: --jobs N, else
// MEMEX_MOBILE_BUILD_JOBS, else 6 (the developer's own builds default to 2).
//
// iOS --swap-bundle [<from-namespace>]: no Xcode build. Copies the Memex.app
// of <from-namespace> (default: this namespace's own app), then writes this
// namespace's values into the only two files that hold them: main.jsbundle
// (Hermes bytecode, bundled and compiled the way the Xcode bundle phase does)
// and EXConstants.bundle/app.config, and signs the app again (ad hoc, as the
// simulator build is). Only for changes in the shell's JavaScript or a new
// namespace: native code, Info.plist and the share extension stay as built.

import { execFileSync, spawn } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../..",
);
const mobileRoot = path.join(repoRoot, "client/touchpoints/mobile");
const cliArgs = process.argv.slice(2);
const jobsFlag = cliArgs.indexOf("--jobs");
const jobs = jobsFlag === -1 ? undefined : cliArgs.splice(jobsFlag, 2)[1];
const swapFlag = cliArgs.indexOf("--swap-bundle");
const swapFrom =
  swapFlag === -1
    ? undefined
    : cliArgs[swapFlag + 1] && !cliArgs[swapFlag + 1].startsWith("--")
      ? cliArgs.splice(swapFlag, 2)[1]
      : (cliArgs.splice(swapFlag, 1), null);
const outputDirFlag = cliArgs.indexOf("--output-dir");
const explicitOutputDir =
  outputDirFlag === -1 ? undefined : cliArgs.splice(outputDirFlag, 2)[1];
const [namespace, platform = "ios"] = cliArgs;
if (!namespace || (platform !== "ios" && platform !== "android")) {
  console.error(
    "Usage: build-app.mjs <namespace> [ios|android] [--jobs N] [--output-dir <dir>] [--swap-bundle [<from-namespace>]]",
  );
  process.exit(2);
}
if (swapFrom !== undefined && platform !== "ios") {
  console.error(
    "--swap-bundle is iOS only; an Android warm build takes seconds.",
  );
  process.exit(2);
}

const namespaceFile = path.join(
  repoRoot,
  ".cache/e2e",
  namespace,
  "namespace.json",
);
const stack = JSON.parse(readFileSync(namespaceFile, "utf8"));
const envFile = readFileSync(stack.envFile, "utf8");
// The backend takes the last value of a repeated name, so this does too.
const publishableKey = [...envFile.matchAll(/^MEMEX_PUBLISHABLE_KEY=(.*)$/gm)]
  .at(-1)?.[1]
  ?.trim()
  .replace(/^(['"])(.*)\1$/, "$2");
if (!publishableKey) {
  throw new Error(`${stack.envFile} has no MEMEX_PUBLISHABLE_KEY.`);
}
const origin = new URL(stack.baseUrl);
const outputDir = explicitOutputDir
  ? path.resolve(repoRoot, explicitOutputDir)
  : path.join(repoRoot, ".cache/e2e", `${namespace}-app`, platform);
mkdirSync(outputDir, { recursive: true });

const env = {
  ...process.env,
  MEMEX_PUBLIC_ORIGIN: origin.origin,
  EXPO_PUBLIC_MEMEX_PUBLISHABLE_KEY: publishableKey,
  EXPO_PUBLIC_MEMEX_WEB_PORT: origin.port,
  MEMEX_MOBILE_BUILD_JOBS: jobs ?? process.env.MEMEX_MOBILE_BUILD_JOBS ?? "6",
};

if (platform === "ios" && swapFrom !== undefined) {
  await swapIosBundle(swapFrom ?? namespace);
} else if (platform === "ios") {
  const child = spawn(
    process.execPath,
    [
      "scripts/run-expo-command.mjs",
      "--local-backend",
      "run:ios",
      "--configuration",
      "Release",
      "--device",
      "generic",
      "--output",
      outputDir,
    ],
    {
      cwd: mobileRoot,
      env: {
        ...env,
        // Read by scripts/build-tools/xcodebuild.
        MEMEX_MOBILE_DERIVED_DATA_PATH: path.join(
          repoRoot,
          ".cache/e2e",
          `${namespace}-app`,
          "ios-derived-data",
        ),
        // The simulators run on this Mac, so one architecture is enough.
        MEMEX_MOBILE_BUILD_ARCHS: process.arch === "arm64" ? "arm64" : "x86_64",
      },
      stdio: "inherit",
    },
  );
  child.on("exit", (code) => {
    if (code !== 0) process.exit(code ?? 1);
    const app = readdirSync(outputDir).find((name) => name.endsWith(".app"));
    console.log(
      `[mobile-e2e] App: ${path.join(outputDir, app ?? "<missing>")}`,
    );
  });
} else {
  // Android: Gradle directly, with the same local-backend env profile that
  // run-expo-command.mjs applies, plus an init script that lets this E2E
  // build reach the namespace over http://localhost (a release APK refuses
  // cleartext otherwise). Nothing is installed; the test run installs it.
  const { LOCAL_BACKEND_ENV_PROFILE, withEnvProfile } = await import(
    path.join(mobileRoot, "scripts/env-profile.mjs")
  );
  const { withMobileBuildResourceLimits } = await import(
    path.join(mobileRoot, "scripts/build-resource-limits.mjs")
  );
  const gradleEnv = withMobileBuildResourceLimits(
    withEnvProfile({
      env: {
        // The local emulators are arm64 (Apple silicon); one ABI keeps
        // the native build short.
        ORG_GRADLE_PROJECT_reactNativeArchitectures: "arm64-v8a",
        ...env,
        EXPO_MOBILE_APP_PLATFORM: "android",
      },
      cwd: mobileRoot,
      profile: LOCAL_BACKEND_ENV_PROFILE,
    }),
  );
  // The repo's .env holds a RevenueCat *test* key, and a release build
  // closes itself after sign-in when it finds one ("Wrong API Key"). No
  // purchase runs against a local stack, so the E2E build has no key; the
  // app then skips RevenueCat (its sync failure is caught).
  gradleEnv.EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY = "";
  gradleEnv.EXPO_PUBLIC_REVENUECAT_API_KEY = "";
  const initScript = path.join(
    repoRoot,
    "testing/e2e/mobile/scripts/android-e2e-cleartext.init.gradle",
  );
  if (!existsSync(path.join(mobileRoot, "android/gradlew"))) {
    // Fresh worktrees and CI checkouts have no prebuilt android/ folder yet.
    execFileSync(
      process.execPath,
      [
        "scripts/run-expo-command.mjs",
        "--local-backend",
        "prebuild",
        "--platform",
        "android",
        "--no-install",
      ],
      { cwd: mobileRoot, env: gradleEnv, stdio: "inherit" },
    );
  }
  const child = spawn(
    "./gradlew",
    [
      // The env is baked into the JS bundle, but it is no Gradle input:
      // rebuild the bundle so this namespace's values replace any older ones.
      "app:createBundleReleaseJsAndAssets",
      "--rerun",
      "app:assembleRelease",
      "--init-script",
      initScript,
    ],
    { cwd: path.join(mobileRoot, "android"), env: gradleEnv, stdio: "inherit" },
  );
  child.on("exit", (code) => {
    if (code !== 0) process.exit(code ?? 1);
    const apk = path.join(outputDir, "memex.apk");
    copyFileSync(
      path.join(
        mobileRoot,
        "android/app/build/outputs/apk/release/app-release.apk",
      ),
      apk,
    );
    console.log(`[mobile-e2e] APK: ${apk}`);
  });
}

async function swapIosBundle(fromNamespace) {
  const started = Date.now();
  const source = path.join(
    repoRoot,
    ".cache/e2e",
    `${fromNamespace}-app`,
    "ios",
    "Memex.app",
  );
  const app = path.join(outputDir, "Memex.app");
  if (!existsSync(source)) {
    throw new Error(
      `${source} is missing: build it first (build-app.mjs ${fromNamespace} ios).`,
    );
  }
  if (source !== app) {
    rmSync(app, { recursive: true, force: true });
    // APFS clone: no copy of the 100+ MB app on disk.
    execFileSync("cp", ["-cR", source, app]);
  }
  const { LOCAL_BACKEND_ENV_PROFILE, withEnvProfile } = await import(
    path.join(mobileRoot, "scripts/env-profile.mjs")
  );
  // The env the Xcode bundle phase sees under run-expo-command.mjs --local-backend.
  const bundleEnv = withEnvProfile({
    env: { ...env, EXPO_MOBILE_APP_PLATFORM: "ios" },
    cwd: mobileRoot,
    profile: LOCAL_BACKEND_ENV_PROFILE,
  });
  const run = (command, args) =>
    execFileSync(command, args, {
      cwd: mobileRoot,
      env: bundleEnv,
      stdio: "inherit",
    });
  const mobileRequire = createRequire(path.join(mobileRoot, "package.json"));
  const expoRequire = createRequire(mobileRequire.resolve("expo/package.json"));

  // 1. EXConstants.bundle/app.config, as expo-constants' build phase writes it.
  run(process.execPath, [
    path.join(
      path.dirname(expoRequire.resolve("expo-constants/package.json")),
      "scripts/getAppConfig.js",
    ),
    mobileRoot,
    path.join(app, "EXConstants.bundle"),
  ]);

  // 2. main.jsbundle, as react-native-xcode.sh makes it for Release + Hermes.
  const entry = execFileSync(
    process.execPath,
    [
      "-e",
      "require('expo/scripts/resolveAppEntry')",
      mobileRoot,
      "ios",
      "absolute",
    ],
    { cwd: mobileRoot, env: bundleEnv, encoding: "utf8" },
  )
    .trim()
    .split("\n")
    .pop();
  const work = mkdtempSync(path.join(os.tmpdir(), "memex-e2e-bundle-"));
  const plainBundle = path.join(work, "main.jsbundle");
  run(process.execPath, [
    expoRequire.resolve("@expo/cli"),
    "export:embed",
    "--entry-file",
    entry,
    "--platform",
    "ios",
    "--dev",
    "false",
    "--reset-cache",
    "--bundle-output",
    plainBundle,
    "--assets-dest",
    app,
    "--minify",
    "false",
  ]);
  const hermesc = path.join(
    mobileRoot,
    "ios/Pods/hermes-engine/destroot/bin/hermesc",
  );
  run(hermesc, [
    "-emit-binary",
    "-max-diagnostic-width=80",
    "-O",
    "-out",
    path.join(app, "main.jsbundle"),
    plainBundle,
  ]);
  rmSync(work, { recursive: true, force: true });

  // 3. The resources changed, so sign again the way the build signed it.
  run("codesign", [
    "--force",
    "--sign",
    "-",
    "--preserve-metadata=identifier,entitlements,flags",
    app,
  ]);
  run("codesign", ["--verify", "--strict", app]);
  console.log(
    `[mobile-e2e] App: ${app} (bundle swapped from ${fromNamespace} in ${Math.round((Date.now() - started) / 1000)} s)`,
  );
}
