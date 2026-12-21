/** @type {import('@expo/fingerprint').Config} */
const config = {
  preset: "balanced",
  // Keep CI, local review, and expo-updates managed-workflow fingerprinting aligned
  // regardless of prebuilt native folders, local caches, signing material, or tests.
  ignorePaths: [
    "android/**/*",
    "ios/**/*",
    "**/.expo/**/*",
    "**/dist/**/*",
    "**/web-build/**/*",
    "**/coverage/**/*",
    "**/.turbo/**/*",
    "**/.cache/**/*",
    "**/*.tsbuildinfo",
    ".local-ios-build-number",
    ".local-ios-podfile-sha256",
    ".env*",
    "credentials.json",
    "credentials/**/*",
    ".secrets/**/*",
    "certs/**/*",
    "keys/**/*",
    "**/*.pem",
    "**/*.p8",
    "**/*.p12",
    "**/*.jks",
    "**/*.key",
    "**/*.mobileprovision",
    "**/*.orig.*",
    "**/.metro-health-check*",
    "**/.cursor/**/*",
    "**/.vscode/**/*",
    "**/__tests__/**/*",
    "**/*.test.*",
    "**/*.spec.*",
    "docs/**/*",
    "store-listings/**/*",
    "fastlane/**/*",
    "README.md",
  ],
  // Extends the balanced preset skips: scripts, .gitignore, and env-populated extra
  // runtime values do not change native code, while native plugins and assets stay hashed.
  sourceSkips: [
    "ExpoConfigVersions",
    "ExpoConfigRuntimeVersionIfString",
    "ExpoConfigExtraSection",
    "PackageJsonScriptsAll",
    "GitIgnore",
    "EasJson",
    "Easignore",
    "AutolinkingConfigPaths",
  ],
  // with-native-app-update-module copies Kotlin sources via fs.readFile during prebuild,
  // so ExpoConfigLoader does not discover them automatically.
  extraSources: [
    {
      type: "dir",
      filePath: "plugins/native-app-update",
      reasons: ["nativeAppUpdatePlugin"],
    },
  ],
  // app.config.ts attaches updates.codeSigning* only when gitignored ./certs/certificate.pem
  // exists on disk; strip those keys so clean checkouts and signed release runners agree.
  fileHookTransform(source, chunk, isEndOfFile) {
    if (
      source.type === "contents" &&
      source.id === "expoConfig" &&
      isEndOfFile &&
      typeof chunk === "string"
    ) {
      const parsed = JSON.parse(chunk);
      if (parsed && typeof parsed === "object" && parsed.updates) {
        delete parsed.updates.codeSigningCertificate;
        delete parsed.updates.codeSigningMetadata;
      }
      return JSON.stringify(parsed);
    }

    return chunk;
  },
};

module.exports = config;
