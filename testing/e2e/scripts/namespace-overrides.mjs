import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Effect } from "effect";
import { build } from "esbuild";
import { io } from "../../../server/launcher/io.mjs";
import {
  loadPerformanceProfilesEffect,
  validatePerformanceValues,
} from "../../../server/launcher/performance.mjs";
import { parseEnvFile } from "../../../server/launcher/storage-environment.mjs";
import { FAKE_OPENROUTER_KEY } from "../fake-openrouter/key.ts";
import { overridesMarker } from "./namespace-env.mjs";

// The values come from the launcher's preset, so that a change of the preset
// also reaches the namespaces.
const ecoPerformanceEnv = Effect.fnUntraced(function* () {
  const profiles = yield* loadPerformanceProfilesEffect();
  const values = Object.fromEntries(
    profiles.settings.map(({ id, values: presets }) => [id, presets.eco]),
  );
  return validatePerformanceValues(values, profiles).envVars;
});

function namespacePorts(offset) {
  // rest (3000) + 1000 would hit Realtime's internal port (4000) of the stack
  // 1000 below it, and 4000 + 1000 is macOS AirPlay (5000). Both move by 50.
  return {
    PGRST_SERVER_PORT: 3050 + offset,
    PGRST_ADMIN_SERVER_PORT: 3051 + offset,
    REALTIME_INTERNAL_PORT: 4050 + offset,
  };
}

/**
 * Makes one plain file of the fake OpenRouter. Core has a small heap limit, and
 * Node's own TypeScript loader would take several megabytes of it.
 */
const buildFakeOpenRouter = Effect.fnUntraced(function* (home) {
  const outfile = path.join(home, "fake-openrouter.mjs");
  yield* io(() =>
    build({
      entryPoints: [
        fileURLToPath(
          new URL("../fake-openrouter/preload.mjs", import.meta.url),
        ),
      ],
      outfile,
      bundle: true,
      format: "esm",
      platform: "node",
      logLevel: "warning",
    }),
  );
  return pathToFileURL(outfile).href;
});

export const writeOverrides = Effect.fnUntraced(function* ({ home, offset }) {
  const envFile = path.join(home, ".env");
  const current = yield* io(() => readFile(envFile, "utf8"));
  const base = current.split(overridesMarker)[0].replace(/\n*$/, "\n");
  const own = parseEnvFile(base);
  const serverPort = 3210 + offset;
  const origin = `http://localhost:${serverPort}`;
  const lines = [
    "",
    overridesMarker,
    "# Rewritten on every `up`; edit namespace-overrides.mjs instead.",
    `MEMEX_LAUNCHER_PORT_OFFSET=${offset}`,
    // No repository env file (server/.env.local, server/functions/.env,
    // server/services/local/.env) reaches the namespace: only this file.
    "MEMEX_LAUNCHER_ISOLATED_ENV=true",
    // E2E namespaces copy prebuilt runtime bundles on refresh and never use
    // `node --watch` on workers or provider-runtime.
    "MEMEX_LAUNCHER_DISABLE_WATCH=true",
    "MEMEX_LAUNCHER_SMALL_WAL=true",
    `MEMEX_LAUNCHER_PROVIDER_PRELOAD=${yield* buildFakeOpenRouter(home)}`,
    // Several namespaces run at once on one Mac, each with little data.
    // A value above this block or in provider-keys.env wins, such as the
    // short idle sleep that run-full.mjs sets for one namespace.
    ...Object.entries(yield* ecoPerformanceEnv())
      .filter(([k]) => !Object.hasOwn(own, k))
      .map(([k, v]) => `${k}=${v}`),
    ...Object.entries(namespacePorts(offset)).map(([k, v]) => `${k}=${v}`),
    `MEMEX_PUBLIC_ORIGIN=${origin}`,
    `MEMEX_WEB_PORT=${serverPort}`,
    `MEMEX_WEB_APP_ORIGIN=${origin}`,
    `MEMEX_RUNTIME_ROOT=${path.join(home, "runtime")}`,
    `MEMEX_WEB_ROOT=${path.join(home, "web")}`,
    "MEMEX_SOCIAL_PROVIDER_MODE=disabled",
    // Test backends never report to Memex's real Sentry.
    "MEMEX_DISABLE_SENTRY=1",
    "",
  ];
  // Secrets self-hosted setup generates per instance
  // (client/touchpoints/self-hosting/setup/server.mjs persistentSecret) and
  // local mode used to inherit from repo env files. Generated once per
  // namespace and kept in <home>/generated-secrets.env.
  const generatedFile = path.join(home, "generated-secrets.env");
  const generated = existsSync(generatedFile)
    ? (yield* io(() => readFile(generatedFile, "utf8"))).trim()
    : "";
  const missing = ["OPENROUTER_KEY_ENCRYPTION_KEY"].filter(
    (name) => !new RegExp(`^${name}=`, "m").test(generated),
  );
  if (missing.length > 0) {
    const added = missing.map(
      (name) => `${name}=${randomBytes(32).toString("base64url")}`,
    );
    yield* io(() =>
      writeFile(
        generatedFile,
        [generated, ...added].filter(Boolean).join("\n") + "\n",
        { mode: 0o600 },
      ),
    );
  }
  lines.push(
    "# Generated per namespace (generated-secrets.env)",
    (yield* io(() => readFile(generatedFile, "utf8"))).trim(),
    "",
  );
  // Optional per-namespace provider keys (never committed, never printed):
  // <home>/provider-keys.env wins over everything above and can enable a paid
  // provider (for example MEMEX_SOCIAL_PROVIDER_MODE=socialcrawl). The only way
  // a key reaches a namespace. An AI key in it is left out, see below.
  const providerKeysFile = path.join(home, "provider-keys.env");
  if (existsSync(providerKeysFile)) {
    lines.push(
      "# Provider keys from provider-keys.env",
      (yield* io(() => readFile(providerKeysFile, "utf8")))
        .replace(/^.*(?:OPENROUTER|TYPESAFE)_API_KEY=.*\n?/gm, "")
        .trim(),
      "",
    );
  }
  lines.push(
    "# The fake OpenRouter accepts only this key. No test uses a real one.",
    `OPENROUTER_API_KEY=${FAKE_OPENROUTER_KEY}`,
    "",
  );
  yield* io(() => writeFile(envFile, base + lines.join("\n"), { mode: 0o600 }));
});
