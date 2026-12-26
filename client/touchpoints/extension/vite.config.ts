import { resolve } from "path";
import { defineConfig } from "vite";
import {
  CONTENT_SCRIPT_HOT_UI_BUNDLE_FILE,
  CONTENT_SCRIPT_UI_BUNDLE_FILE,
  CONTENT_SCRIPT_UI_CHUNKS_DIR,
} from "../../build-config/constants";
import { resolveBuildContext } from "../../build-config/context";
import {
  createEscapeNonAsciiJavaScriptPlugin,
  runExtensionPostBuild,
} from "../../build-config/extension/post-build";
import { clientDir, repoRoot } from "../../build-config/paths";
import { createBackgroundLogicBundlesPlugin } from "../../build-config/plugins/background-logic-bundles";
import { createForbiddenDatabaseSdkDependencyPlugin } from "../../build-config/plugins/forbid-database-sdk";
import { createClientConfig } from "../../build-config/preset";

const TARGET_ENTRYPOINTS: Record<string, string> = {
  "content-script": resolve(
    clientDir,
    "touchpoints/extension/content-script.tsx",
  ),
  "content-script-ui": resolve(
    clientDir,
    "touchpoints/extension/content-script-ui.tsx",
  ),
  "pdf-probe": resolve(clientDir, "touchpoints/extension/pdf-probe.ts"),
  "content-script-dev-shell": resolve(
    clientDir,
    "touchpoints/extension/content-script-dev.ts",
  ),
  "content-script-ui-dev": resolve(
    clientDir,
    "touchpoints/extension/content-script-ui-dev.tsx",
  ),
  "twitter-main-world": resolve(
    clientDir,
    "touchpoints/extension/twitter-main-world.ts",
  ),
  background: resolve(clientDir, "touchpoints/extension/background.ts"),
  options: resolve(clientDir, "touchpoints/extension/options.tsx"),
  "offscreen-latex": resolve(
    clientDir,
    "touchpoints/extension/offscreen-latex.ts",
  ),
};

// A build without BUILD_TARGET bundles all of these in one run.
const EXTENSION_ENTRIES = [
  "content-script",
  "content-script-ui",
  "pdf-probe",
  "twitter-main-world",
  "background",
  "options",
  "offscreen-latex",
];

export default defineConfig(async ({ mode, command }) => {
  const ctx = await resolveBuildContext({
    mode,
    command,
    touchpoint: "extension",
  });
  const { target, isHotUiDevTarget, isSingleTarget } = ctx;
  // content-script.js is a classic script that loads this ES module, so
  // the module's lazy imports become chunks instead of being inlined.
  const isContentScriptUiTarget = target === "content-script-ui";

  const input: Record<string, string> = {};
  if (target) {
    input[target] = TARGET_ENTRYPOINTS[target];
  } else {
    for (const entry of EXTENSION_ENTRIES) {
      input[entry] = TARGET_ENTRYPOINTS[entry];
    }
  }

  const config = createClientConfig({
    ctx,
    input,
    entryFileNames: {
      "content-script-dev-shell": "content-script.js",
      "content-script-ui-dev": CONTENT_SCRIPT_HOT_UI_BUNDLE_FILE,
      "content-script-ui": CONTENT_SCRIPT_UI_BUNDLE_FILE,
    },
    format:
      !isHotUiDevTarget && !isContentScriptUiTarget && isSingleTarget
        ? "iife"
        : "es",
    preserveEntrySignatures:
      isHotUiDevTarget || isContentScriptUiTarget ? "exports-only" : undefined,
    pluginsAfterManifest: [
      createForbiddenDatabaseSdkDependencyPlugin({
        rootDir: repoRoot,
        // content-script.js only loads this module, so the module
        // keeps the content script's guard.
        target: isContentScriptUiTarget ? "content-script" : target,
      }),
      createBackgroundLogicBundlesPlugin({ rootDir: repoRoot, target }),
    ],
    pluginsAfterSsl: [
      createEscapeNonAsciiJavaScriptPlugin(),
      {
        name: "copy-assets",
        closeBundle: () => runExtensionPostBuild(ctx),
      },
    ],
  });

  if (isContentScriptUiTarget) {
    const output = config.build?.rollupOptions?.output;
    if (output == null || Array.isArray(output)) {
      throw new Error("Expected a single output for content-script-ui");
    }
    // The entry and its static imports always load together, so they are one
    // file: the browser needs far longer for hundreds of small ones.
    output.codeSplitting = {
      groups: [{ name: "content-script-ui", test: /content-script-ui\.tsx$/ }],
    };
    // Chunks import each other by relative path, so they resolve against
    // the extension origin, not the host page.
    output.chunkFileNames = `${CONTENT_SCRIPT_UI_CHUNKS_DIR}/[name]-[hash].js`;
    // Preload links would go into the host page's document and resolve
    // against its origin.
    config.build!.modulePreload = false;
  }

  return config;
});
