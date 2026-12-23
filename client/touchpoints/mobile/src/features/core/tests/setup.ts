import { GlobalUILogic } from "~/features/global-ui-state/ui/global-ui-logic";
import type { MemexTestOptions } from "@app/common/features/testing/utils/database";
import type { AppDependencies } from "~/features/core/types";
import { setupDependencies } from "~/features/core/tests/test-dependencies";
import type { MobileStorageModules } from "~/features/core/storage/types";

export interface MobileAppTestContext extends AppDependencies {
  globalLogic: GlobalUILogic;
  storage: MobileStorageModules;
}

export interface MobileAppTestOptions extends MemexTestOptions {}

export async function setupMobileAppTest(
  _options: MobileAppTestOptions,
): Promise<MobileAppTestContext> {
  const deps = setupDependencies();
  const globalLogic = new GlobalUILogic(deps);

  return {
    globalLogic,
    ...deps,
  };
}
