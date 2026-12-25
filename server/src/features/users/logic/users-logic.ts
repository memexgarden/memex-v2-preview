import { Logic } from "@app/common/features/core/logic/logic";
import type { BackendStorageModules } from "~/features/core/types";

type UserStorage = BackendStorageModules["user"];

type UsersDeps = {
  storage: Pick<BackendStorageModules, "user">;
};

export class UsersLogic extends Logic<UsersDeps, Record<string, never>> {
  constructor(deps: UsersDeps) {
    super({ deps, initialState: {} });
  }

  getUserEffect(userId: string) {
    return this.deps.storage.user.getUserEffect(userId);
  }

  getUser(
    ...args: Parameters<UserStorage["getUser"]>
  ): ReturnType<UserStorage["getUser"]> {
    return this.deps.storage.user.getUser(...args);
  }

  getUserByEmail(
    ...args: Parameters<UserStorage["getUserByEmail"]>
  ): ReturnType<UserStorage["getUserByEmail"]> {
    return this.deps.storage.user.getUserByEmail(...args);
  }

  updateUser(
    ...args: Parameters<UserStorage["updateUser"]>
  ): ReturnType<UserStorage["updateUser"]> {
    return this.deps.storage.user.updateUser(...args);
  }

  changeOnboardingPath(
    ...args: Parameters<UserStorage["changeOnboardingPath"]>
  ): ReturnType<UserStorage["changeOnboardingPath"]> {
    return this.deps.storage.user.changeOnboardingPath(...args);
  }

  getEntitlement(
    ...args: Parameters<UserStorage["getEntitlement"]>
  ): ReturnType<UserStorage["getEntitlement"]> {
    return this.deps.storage.user.getEntitlement(...args);
  }

  getEntitlementResolution(
    ...args: Parameters<UserStorage["getEntitlementResolution"]>
  ): ReturnType<UserStorage["getEntitlementResolution"]> {
    return this.deps.storage.user.getEntitlementResolution(...args);
  }

  consumeUsageBalanceAtomically(
    ...args: Parameters<UserStorage["consumeUsageBalanceAtomically"]>
  ): ReturnType<UserStorage["consumeUsageBalanceAtomically"]> {
    return this.deps.storage.user.consumeUsageBalanceAtomically(...args);
  }

  patchEntitlementAtomically(
    ...args: Parameters<UserStorage["patchEntitlementAtomically"]>
  ): ReturnType<UserStorage["patchEntitlementAtomically"]> {
    return this.deps.storage.user.patchEntitlementAtomically(...args);
  }
}
