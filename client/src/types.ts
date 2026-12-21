import type { BackgroundModuleRemoteInterfaces } from "@/background-worker/types";
import type { UIServices } from "@/services/content-script/types";
import type { StorageModules } from "@/storage/types";

export interface ExtDependencies {
  services: UIServices;
  bgModules: BackgroundModuleRemoteInterfaces;
  storage?: Pick<StorageModules, "contentViewerFiles">;
}
