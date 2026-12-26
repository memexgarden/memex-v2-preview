import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
import { WeightedSequencer } from "../../../../scripts/ci/weighted-sequencer";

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
    name: "provider",
    environment: "node",
    sequence: { sequencer: WeightedSequencer },
    include: ["src/**/*.test.ts"],
    globalSetup: [
      "src/features/provider-state/utils/test-database-template.ts",
    ],
  },
});
