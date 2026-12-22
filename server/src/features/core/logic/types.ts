import type { BackendServicesModules, BackendStorageModules } from "../types";

export type BackendLogicProps<
  StorageKeys extends keyof BackendStorageModules = never,
  ServiceKeys extends keyof BackendServicesModules = never,
> = {
  storage: Pick<BackendStorageModules, StorageKeys>;
  services: Pick<BackendServicesModules, ServiceKeys>;
};
