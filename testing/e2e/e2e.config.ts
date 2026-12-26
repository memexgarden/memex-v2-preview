import type { E2EConfig } from "e2e";
import { web } from "@e2e-dev/web";
import { webApp } from "./project.ts";

function resolveWorkers(raw: string | undefined): number {
  const trimmed = raw?.trim();
  if (!trimmed) return 1;
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(
      `E2E_WORKERS must be a whole number of at least 1, got "${raw}"`,
    );
  }
  return parsed;
}

export default {
  tests: ["testing/e2e/scenarios/**/*.e2e.ts"],
  targets: [
    {
      name: "web",
      engine: web(),
      // Copy actions write to the system clipboard; scenarios read it back.
      app: {
        ...webApp,
        permissions: {
          "clipboard-read": "grant",
          "clipboard-write": "grant",
        },
      },
    },
  ],
  workers: resolveWorkers(process.env.E2E_WORKERS),
  retries: 0,
  timeout: 60_000,
  output: process.env.E2E_OUTPUT ?? "testing/e2e/.artifacts/web",
  reporters: ["list", "junit", "markdown"],
  trace: "retain-on-failure",
  video: "retain-on-failure",
} satisfies E2EConfig;
