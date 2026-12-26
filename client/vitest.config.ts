import { defineConfig } from "vitest/config";
import { resolve } from "path";
import react from "@vitejs/plugin-react";
import babel from "@rolldown/plugin-babel";
import { WeightedSequencer } from "../scripts/ci/weighted-sequencer";
import createUiTestIdBabelPlugin from "./vite-plugins/ui-test-id-babel-plugin.mjs";

export default defineConfig({
  root: __dirname,
  plugins: [
    react(),
    babel({
      // Only JSX source files need generated data-testid attributes in tests;
      // skipping plain .ts/.js modules and test files avoids running Babel on
      // the rest of the client module graph.
      include: /\.[jt]sx(?:$|\?)/,
      exclude: [/[/\\]node_modules[/\\]/, /\.(?:test|spec)\.[jt]sx(?:$|\?)/],
      plugins: [
        [createUiTestIdBabelPlugin, { projectRoot: resolve(__dirname, "..") }],
      ],
    }),
    {
      // The build makes this module. Tests do not need the icons.
      name: "empty-mobile-sidebar-inline-icons",
      resolveId: (id) =>
        id === "virtual:memex-mobile-sidebar-inline-icons" ? id : undefined,
      load: (id) =>
        id === "virtual:memex-mobile-sidebar-inline-icons"
          ? "export const MOBILE_SIDEBAR_INLINE_ICONS = {};"
          : undefined,
    },
  ],
  resolve: {
    alias: [
      {
        find: "@/functions",
        replacement: resolve(__dirname, "../server/src/functions"),
      },
      {
        find: /^@\//,
        replacement: `${resolve(__dirname, "src")}/`,
      },
      {
        find: /^@app\/common\//,
        replacement: `${resolve(__dirname, "../common/src")}/`,
      },
      {
        find: /^~\//,
        replacement: "",
        customResolver(source, importer) {
          const backendSource = resolve(__dirname, "../server/src");
          const sourceRoot = importer?.startsWith(`${backendSource}/`)
            ? backendSource
            : resolve(__dirname, "src");
          return this.resolve(resolve(sourceRoot, source), importer, {
            skipSelf: true,
          });
        },
      },
    ],
  },
  test: {
    alias: [
      {
        find: /^obsidian$/,
        replacement: resolve(
          __dirname,
          "touchpoints/obsidian/test-obsidian-host.ts",
        ),
      },
    ],
    name: "app",
    globals: true,
    environment: "node",
    include: [
      "build-config/**/*.test.ts",
      "src/**/*.test.ts",
      "src/**/*.test.tsx",
      "touchpoints/{web,extension,in-page-runtimes,obsidian,bookmarklet}/**/*.test.{ts,tsx}",
    ],
    globalSetup: ["../testing/e2e/pglite/test-server-pool.ts"],
    setupFiles: ["src/features/testing/utils/vitest-console-filter.setup.ts"],
    fileParallelism: false,
    sequence: { sequencer: WeightedSequencer },
    // CI runs four files at a time, where the defaults are too short: 1 second
    // for a poll, 5 for the first test of a file, and 10 for beforeAll hooks
    // that bundle with esbuild and launch Chromium.
    expect: { poll: { timeout: 4_000 } },
    testTimeout: 15_000,
    hookTimeout: 30_000,
    env: {
      METADATA_SERVER_DETECTION: "none",
      VITE_MEMEX_PUBLIC_ORIGIN: "http://127.0.0.1:54321",
      MEMEX_PUBLIC_ORIGIN: "http://127.0.0.1:54321",
      MEMEX_SOCIAL_PROVIDER_MODE: "disabled",
    },
  },
  define: {
    "import.meta.env.VITE_USE_EMULATOR": true,
    "import.meta.env.VITE_IS_BOOKMARKLET": false,
  },
});
