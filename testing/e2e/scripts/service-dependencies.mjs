import path from "node:path";
import { withFolderLock } from "./folder-lock.mjs";
import { e2eRoot, log, runInherit } from "./namespace-build.mjs";

/**
 * Installs the packages of the two services that have their own lockfile
 * outside the workspace, so a root install leaves them out. Their production
 * image installs them the same way. Several namespaces can start at once.
 */
export function installServiceDependencies() {
  return withFolderLock(
    path.join(e2eRoot, "_service-dependencies.lock"),
    async () => {
      for (const service of ["auth", "storage-gateway"]) {
        await runInherit("pnpm", [
          "--dir",
          `server/services/railway/${service}`,
          "install",
          "--frozen-lockfile",
          "--prod",
          "--ignore-workspace",
        ]);
      }
    },
    { onWait: () => log("Waiting for another install of the services...") },
  );
}
