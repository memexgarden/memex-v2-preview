import type { BackendStorageModules } from "~/features/core/types";
import { Logic } from "@app/common/features/core/logic/logic";

type PageInteractionsStorage = BackendStorageModules["pageInteractions"];

type ContentEntityPersistenceLogicDeps = {
  storage: Pick<BackendStorageModules, "pageInteractions">;
};

export class ContentEntityPersistenceLogic extends Logic<
  ContentEntityPersistenceLogicDeps,
  Record<string, never>
> {
  constructor(deps: ContentEntityPersistenceLogicDeps) {
    super({ deps, initialState: {} });
  }

  saveContentEntity(
    ...args: Parameters<PageInteractionsStorage["saveContentEntity"]>
  ): ReturnType<PageInteractionsStorage["saveContentEntity"]> {
    return this.deps.storage.pageInteractions.saveContentEntity(...args);
  }

  patchContentEntityMetadata(
    ...args: Parameters<PageInteractionsStorage["patchContentEntityMetadata"]>
  ): ReturnType<PageInteractionsStorage["patchContentEntityMetadata"]> {
    return this.deps.storage.pageInteractions.patchContentEntityMetadata(
      ...args,
    );
  }
}
