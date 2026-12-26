import path from "node:path";
import type { MemexServicesCredential } from "@app/common/features/memex-services/types";
import type { RegisteredFunctionNames } from "../../cloud-functions/types";
import type { SelfHostedServerConfig } from "../../self-hosting/runtime/config";
import { createConsoleLogger } from "./create-console-logger";

/**
 * What the self-hosted server needs from other files: the registered function
 * names, Storage and Logic. Each `load` function imports its code on the first
 * call, so that the server starts without it.
 */
export function createSelfHostedServerDependencies(
  config: SelfHostedServerConfig,
) {
  const logger = createConsoleLogger();
  return {
    logger,

    loadFunctionNames(): Promise<RegisteredFunctionNames> {
      return import("../../cloud-functions/utils/registry");
    },

    async loadUpdatePreferencesStorage() {
      const { UpdatePreferencesStorage } =
        await import("../../self-hosting/storage/update-preferences-storage");
      return new UpdatePreferencesStorage({
        filePath: path.join(config.stateRoot, "update-preferences.json"),
      });
    },

    async loadPerformanceSettingsStorage() {
      const { PerformanceSettingsStorage } =
        await import("../../self-hosting/storage/performance-settings-storage");
      return new PerformanceSettingsStorage({
        settingsFilePath: path.join(
          config.stateRoot,
          "performance-settings.json",
        ),
        operationsDirectory: config.operationsDirectory,
      });
    },

    async loadInstanceSetupStorage() {
      const [{ InstanceSetupStorage }, { createRoutedDatabaseClient }] =
        await Promise.all([
          import("../../self-hosting/storage/instance-setup-storage"),
          import("../../self-hosting/runtime/database-client"),
        ]);
      return new InstanceSetupStorage({
        stateRoot: config.stateRoot,
        envPath:
          process.env.MEMEX_RUNTIME_MODE === "self-hosted"
            ? process.env.MEMEX_ENV_FILE
            : undefined,
        database: createRoutedDatabaseClient({ logger }),
        operationsDirectory: config.operationsDirectory,
      });
    },

    /** The stored memex.garden credential of the instance, and the client that uses a credential. */
    async loadMemexServices() {
      const [
        { createRoutedDatabaseClient },
        { MemexServicesCredentialLogic },
        { MemexServicesStorage },
        { ProviderCredentialCryptoService },
        { createMemexServicesClient },
      ] = await Promise.all([
        import("../../self-hosting/runtime/database-client"),
        import("../../memex-services/logic/memex-services-credential-logic"),
        import("../../memex-services/storage/memex-services-storage"),
        import("@app/common/features/provider-credentials/services/provider-credential-crypto-service"),
        import("../../memex-services/utils/create-memex-services-client"),
      ]);
      return {
        credentials: new MemexServicesCredentialLogic({
          storage: new MemexServicesStorage({
            db: createRoutedDatabaseClient({ logger }),
          }),
          services: {
            crypto: new ProviderCredentialCryptoService({
              encryptionKey: config.openRouterKeyEncryptionKey,
              encryptionKeyName: "OPENROUTER_KEY_ENCRYPTION_KEY",
            }),
          },
        }),
        createClient: (credential: MemexServicesCredential) =>
          createMemexServicesClient(credential, config.memexServicesOrigin),
      };
    },
  };
}
