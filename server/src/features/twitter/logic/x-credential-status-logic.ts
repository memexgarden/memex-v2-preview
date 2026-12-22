import { Logic } from "@app/common/features/core/logic/logic";
import type { BackendStorageModules } from "~/features/core/storage/types";

type CredentialStorage = BackendStorageModules["twitterCredentials"];

/** Apart from TwitterLogic, so that billing does not need its services. */
type XCredentialStatusLogicDeps = {
  storage: Pick<BackendStorageModules, "twitterCredentials">;
};

export class XCredentialStatusLogic extends Logic<
  XCredentialStatusLogicDeps,
  Record<string, never>
> {
  constructor(deps: XCredentialStatusLogicDeps) {
    super({ deps, initialState: {} });
  }

  getCredentialStatus(
    ...args: Parameters<CredentialStorage["getCredentialStatus"]>
  ): ReturnType<CredentialStorage["getCredentialStatus"]> {
    return this.deps.storage.twitterCredentials.getCredentialStatus(...args);
  }
}
