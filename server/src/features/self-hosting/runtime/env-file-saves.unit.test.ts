import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Effect } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { parseEnvFile } from "../../../../launcher/storage-environment.mjs";
import { InstanceSetupStorage } from "../storage/instance-setup-storage";
import { createFeatureSettingsRuntime } from "./feature-settings-runtime";
import { createStorageSettingsRuntime } from "./storage-settings-runtime";

it("keeps every setting when admins save at the same time", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "memex-env-file-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const envPath = path.join(root, "memex.env");
  await writeFile(
    envPath,
    [
      "OPENROUTER_API_KEY=old-key",
      "GOOGLE_CLIENT_ID=google-client",
      "GITHUB_CLIENT_ID=github-client",
      "MEMEX_OAUTH_PROVIDERS=google,github,twitter",
      "MEMEX_STORAGE_MODE=s3",
      "",
    ].join("\n"),
  );
  const features = createFeatureSettingsRuntime({
    storage: new InstanceSetupStorage({
      stateRoot: root,
      envPath,
      database: {} as never,
    }),
    restartService: {} as never,
    providerVerification: {} as never,
    memexServicesCredentials: {
      readCredentialKind: () => Effect.succeed(null),
    } as never,
    env: {},
  });
  const removeProvider = (provider: string) =>
    features.save({
      setting: "signInProvider",
      provider,
      clientId: "",
      clientSecret: "",
    });

  await Effect.runPromise(
    Effect.all(
      [
        createStorageSettingsRuntime({
          MEMEX_RUNTIME_MODE: "self-hosted",
          MEMEX_ENV_FILE: envPath,
        }).save({ mode: "local" }),
        features.save({ setting: "openRouter", apiKey: "" }),
        removeProvider("google"),
        removeProvider("github"),
      ],
      { concurrency: "unbounded" },
    ),
  );

  expect(parseEnvFile(await readFile(envPath, "utf8"))).toMatchObject({
    OPENROUTER_API_KEY: "",
    GOOGLE_CLIENT_ID: "",
    GITHUB_CLIENT_ID: "",
    MEMEX_OAUTH_PROVIDERS: "twitter",
    MEMEX_STORAGE_MODE: "local",
  });
});
