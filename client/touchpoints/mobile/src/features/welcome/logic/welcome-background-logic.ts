import { Logic } from "@app/common/features/core/logic/logic";
import type { WelcomeStorageInterface } from "../storage/types";
import type { WelcomeBackgroundRemoteInterface } from "./types";
import type {
  NativeRuntimeServiceInterface,
  WelcomeCloudServiceInterface,
} from "../services/types";

export interface WelcomeBackgroundDependencies {
  nativeRuntime: NativeRuntimeServiceInterface;
  welcomeCloud: WelcomeCloudServiceInterface;
  storage: WelcomeStorageInterface;
}

export class WelcomeBackgroundLogic extends Logic<
  WelcomeBackgroundDependencies,
  Record<string, never>
> {
  readonly remoteInterface: WelcomeBackgroundRemoteInterface;

  constructor(deps: WelcomeBackgroundDependencies) {
    super({ deps, initialState: {} });
    this.remoteInterface = {
      saveSidebarPage: async ({ url, authSession }) => {
        await deps.welcomeCloud.saveContentEntity({
          url,
          authSession,
          functionsUrl: deps.nativeRuntime.getNativeMobileFunctionsUrl(),
          publishableKey: deps.nativeRuntime.getNativeMobilePublishableKey(),
        });
      },
      getMobileActionSidebarVisibility: () =>
        deps.storage.getMobileActionSidebarVisibility(),
      setMobileActionSidebarVisibility: (isVisible) =>
        deps.storage.setMobileActionSidebarVisibility(isVisible),
      buildWebViewPreloadStorageStatements: (params) =>
        deps.storage.buildPreloadStorageStatements(params),
      buildWebViewSharePayloadStorageScript: (params) =>
        deps.storage.buildSharePayloadInjectionScript(params),
    };
  }
}
