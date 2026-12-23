import path from "node:path";
import { fileURLToPath } from "node:url";
import { applyBackendNetworkDefaults } from "../../../launcher/network-defaults.mjs";
import { hasRunningBackup } from "../../features/self-hosting/runtime/backup-activity";
import { loadSelfHostedServerConfig } from "../../features/self-hosting/runtime/config";
import {
  createSelfHostedServer,
  startSelfHostedServer,
} from "../../features/self-hosting/runtime/server";

export {
  createSelfHostedServer,
  hasRunningBackup,
  loadSelfHostedServerConfig,
  startSelfHostedServer,
};

const isEntrypoint =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  applyBackendNetworkDefaults();
  startSelfHostedServer();
}
