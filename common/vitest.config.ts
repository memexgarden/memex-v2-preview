import { resolve } from "path";
import { defineConfig } from "vitest/config";
import { resolveLocalWorkers } from "../client/build/local-workers.ts";

const localWorkers = resolveLocalWorkers();

export default defineConfig({
  root: __dirname,
  resolve: {
    alias: [
      {
        find: /^@\//,
        replacement: `${resolve(__dirname, "../client/src")}/`,
      },
      {
        find: /^@app\/common\//,
        replacement: `${resolve(__dirname, "src")}/`,
      },
    ],
  },
  test: {
    environment: "happy-dom",
    include: ["src/features/**/*.test.ts", "src/features/**/*.test.tsx"],
    ...(localWorkers ? { maxWorkers: localWorkers } : {}),
  },
});
