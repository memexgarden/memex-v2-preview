import { Effect } from "effect";
import { existsSync } from "node:fs";
import path from "node:path";
import { httpReady } from "./probes.mjs";

export const LEGACY_MERGED_SERVICES = new Set([
  "auth",
  "storage-gateway",
  "functions-always-on",
  "functions-serverless",
  "server",
]);

// Pre-cutover compatibility for existing Railway single-service containers
// (auth, storage-gateway, functions-always-on, functions-serverless, server)
// started with `--mode railway --no-deps`.
export function buildLegacySingleService(name, config) {
  const runtimeRoot =
    config.env.MEMEX_RUNTIME_ROOT?.trim() ||
    path.join(config.repoRoot, "dist/server/self-hosted");
  const functionsServerEntry = path.join(runtimeRoot, "functions/server.mjs");

  if (name === "auth") {
    return {
      name: "auth",
      port: config.ports.auth,
      dependsOn: [],
      command: config.nodeBin,
      args: [
        path.join(config.repoRoot, "server/services/railway/auth/server.mjs"),
      ],
      env: {
        NODE_ENV: "production",
        PORT: String(config.ports.auth),
        MEMEX_AUTH_PROVISION_SQL: path.join(
          config.repoRoot,
          "server/services/railway/auth/provision-role.sql",
        ),
      },
      ready: () =>
        httpReady(`http://127.0.0.1:${config.ports.auth}/api/v1/auth/health`),
    };
  }

  if (name === "storage-gateway") {
    return {
      name: "storage-gateway",
      port: config.ports.storageGateway,
      dependsOn: [],
      command: config.nodeBin,
      args: [
        path.join(
          config.repoRoot,
          "server/services/railway/storage-gateway/server.mjs",
        ),
      ],
      env: {
        NODE_ENV: "production",
        PORT: String(config.ports.storageGateway),
      },
      ready: () =>
        httpReady(`http://127.0.0.1:${config.ports.storageGateway}/healthz`),
    };
  }

  if (name === "functions-always-on" || name === "functions-serverless") {
    const tier = name === "functions-always-on" ? "always-on" : "serverless";
    const port =
      tier === "always-on"
        ? config.ports.functionsAlwaysOn
        : config.ports.functionsServerless;
    return {
      name,
      port,
      dependsOn: [],
      command: config.nodeBin,
      args: [functionsServerEntry, "--tier", tier],
      env: {
        ...config.sharedRuntimeEnv,
        PORT: String(port),
        ...config.access[name],
        MEMEX_FUNCTIONS_TIER: tier,
      },
      beforeStart() {
        return Effect.gen(function* () {
          if (!existsSync(functionsServerEntry)) {
            return yield* Effect.fail(
              new Error(
                `Compiled functions entrypoint not found at ${functionsServerEntry}. Run: node server/launcher/cli.mjs prepare`,
              ),
            );
          }
        });
      },
      ready: () => httpReady(`http://127.0.0.1:${port}/ping`),
    };
  }

  return null;
}
