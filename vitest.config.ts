import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      "./client/vitest.config.ts",
      "./common/vitest.config.ts",
      "./server/vitest.config.ts",
      "./client/touchpoints/mobile/vitest.config.ts",
    ],
  },
});
