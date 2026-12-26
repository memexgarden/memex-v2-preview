import { defineConfig } from "vitest/config";
import { loadEnv } from "vite";
import path from "path";
import { WeightedSequencer } from "../scripts/ci/weighted-sequencer";
import { resolveLocalWorkers } from "../client/build/local-workers.ts";

// Integration files share one namespace stack, and each test makes its own
// users, so files can run in parallel. These files must have the stack to
// themselves and run one at a time:
// - launcher-idle-sleep waits for the namespace to go idle; any other traffic
//   keeps it awake (it needs its own short-idle namespace anyway).
// - function-runtime-authorization counts every processing row for the shared
//   Sourdough URL since its start; another file's save of that URL counts too.
// - core-idle-waker asks whether any user has an interrupted save or a recent
//   chat; one that another file stores during the test counts too.
const SERIAL_FILES = [
  "src/features/self-hosting/runtime/launcher-idle-sleep.test.ts",
  "src/features/self-hosting/runtime/function-runtime-authorization.test.ts",
  "src/features/self-hosting/runtime/core-idle-waker.test.ts",
];
// MEMEX_BACKEND_TEST_WORKERS=1 restores the old one-file-at-a-time run.
const PARALLEL_WORKERS = Number(
  process.env.MEMEX_BACKEND_TEST_WORKERS || (resolveLocalWorkers() ?? 4),
);
const INCLUDE = ["src/**/*.test.ts"];
const EXCLUDE = ["lib/**/*", "**/node_modules/**"];
const INCLUDE_SOURCE = [
  "src/features/core/tests/test-services.ts",
  "src/features/auto-tagging/services/test-auto-tagging-backfill-runner-service.ts",
  "src/features/page-interactions/services/test-save-content-bulk-import-runner-service.ts",
  "src/features/page-interactions/services/test-media-transcription-runner-service.ts",
];

const resolve = {
  alias: {
    "~": path.resolve(__dirname, "./src"),
    "~common": path.resolve(__dirname, "./src/common"),
    "@app/common": path.resolve(__dirname, "../common/src"),
    // The package exports its build output. Tests run its source.
    "memex-sdk": path.resolve(__dirname, "../client/touchpoints/sdk/index.ts"),
  },
};

const shared = {
  environment: "node" as const,
  globals: true,
  testTimeout: 30_000,
  setupFiles: ["src/features/core/tests/vitest-console-filter.setup.ts"],
  env: {
    ...loadEnv("test", __dirname, ""),
    MEMEX_PUBLIC_ORIGIN: "http://127.0.0.1:54321",
    MEMEX_SOCIAL_PROVIDER_MODE: "disabled",
  },
};

export default defineConfig({
  root: __dirname,
  test: {
    // The top-level options are the old one-project setup: the repo-root
    // vitest.config.ts loads this file as a single project and ignores
    // `projects`, so that run stays serial as before.
    ...shared,
    name: "backend",
    fileParallelism: false,
    sequence: { sequencer: WeightedSequencer },
    include: INCLUDE,
    exclude: EXCLUDE,
    includeSource: INCLUDE_SOURCE,
    // With multiple backend workers, backend runs before backend-serial.
    // With one worker, Vitest puts backend in its final sequential group.
    projects: [
      {
        root: __dirname,
        resolve,
        test: {
          ...shared,
          name: "backend",
          include: INCLUDE,
          exclude: [...EXCLUDE, ...SERIAL_FILES],
          includeSource: INCLUDE_SOURCE,
          fileParallelism: PARALLEL_WORKERS > 1,
          maxWorkers: PARALLEL_WORKERS,
          sequence: { groupOrder: 0 },
        },
      },
      {
        root: __dirname,
        resolve,
        test: {
          ...shared,
          name: "backend-serial",
          include: SERIAL_FILES,
          exclude: EXCLUDE,
          fileParallelism: false,
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
  resolve,
  server: {
    allowedHosts: ["1accd7a8213d.ngrok-free.app"],
  },
});
