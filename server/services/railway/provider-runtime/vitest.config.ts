import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  resolve: {
    // Same mapping as tsconfig.json `paths`.
    alias: {
      "@app/common": fileURLToPath(
        new URL("../../../../common/src", import.meta.url),
      ),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    globalSetup: [
      "src/features/provider-state/utils/test-database-template.ts",
    ],
  },
});
