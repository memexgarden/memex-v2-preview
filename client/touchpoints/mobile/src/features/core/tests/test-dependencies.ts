import type { AppDependencies } from "../types";
import {
  setupTestServices,
  setupTestStorage,
} from "~/features/core/tests/test-services";
import { setupBackgrounds } from "~/features/core/live/setup-backgrounds";
import type { MobileStorageModules } from "~/features/core/storage/types";

export function setupDependencies(): AppDependencies & {
  storage: MobileStorageModules;
} {
  const services = setupTestServices();
  const storage = setupTestStorage();

  return {
    services,
    storage,
    background: setupBackgrounds(services, storage),
  };
}
