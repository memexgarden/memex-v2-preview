import type { RevenueCatServiceInterface } from "~/features/entitlements/services/types";
import type {
  Deps,
  RevenueCatService,
} from "~/features/entitlements/services/revenue-cat-service";

type RevenueCatServiceModule =
  typeof import("~/features/entitlements/services/revenue-cat-service");

export interface LazyRevenueCatCompositionConfig {
  deps: Deps;
}

export function createLazyRevenueCatService(
  config: LazyRevenueCatCompositionConfig,
): RevenueCatServiceInterface {
  let service: RevenueCatService | null = null;
  let servicePromise: Promise<RevenueCatService> | null = null;

  const loadService = async (): Promise<RevenueCatService> => {
    if (service) {
      return service;
    }

    if (!servicePromise) {
      servicePromise =
        import("~/features/entitlements/services/revenue-cat-service").then(
          (module: RevenueCatServiceModule) => {
            service = new module.RevenueCatService(config.deps);
            return service;
          },
        );
    }

    return servicePromise;
  };

  return {
    configure: async () => {
      const loadedService = await loadService();
      await loadedService.configure();
    },
    syncUser: async (userId) => {
      // A fresh service has no configured user to log out.
      if (!userId && !servicePromise) return;
      const loadedService = await loadService();
      await loadedService.syncUser(userId);
    },
    presentUpgradeOffer: async (params) => {
      const loadedService = await loadService();
      return loadedService.presentUpgradeOffer(params);
    },
    restorePurchases: async (params) => {
      const loadedService = await loadService();
      return loadedService.restorePurchases(params);
    },
  };
}
