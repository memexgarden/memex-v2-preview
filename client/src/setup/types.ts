import type { CommonStorageModules } from "../storage/types";
import type { CommonClientServices } from "../services/types";

export interface CommonAppDependencies {
  services: CommonClientServices;
  storage: CommonStorageModules;
}
