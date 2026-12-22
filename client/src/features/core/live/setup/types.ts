import type { CommonStorageModules } from "@app/common/features/core/types";
import type { CommonClientServices } from "../services/types";

export interface CommonAppDependencies {
  services: CommonClientServices;
  storage: CommonStorageModules;
}
