import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { UIServices } from "@/features/core/live/services/content-script/types";
import type { StorageModules } from "@/features/core/live/storage/types";

export interface ExtDependencies {
  services: UIServices;
  bgModules: BackgroundModuleRemoteInterfaces;
  storage?: Pick<StorageModules, "contentViewerFiles">;
}
