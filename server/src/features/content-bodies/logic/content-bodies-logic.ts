import type { BackendStorageModules } from "~/features/core/types";
import { Logic } from "@app/common/features/core/logic/logic";

type ContentBodiesLogicDeps = {
  storage: Pick<BackendStorageModules, "contentBodies">;
};

export class ContentBodiesLogic extends Logic<
  ContentBodiesLogicDeps,
  Record<string, never>
> {
  constructor(deps: ContentBodiesLogicDeps) {
    super({ deps, initialState: {} });
  }

  offloadMetadataBodies<T extends object>(
    contentEntityId: string,
    metadata: T,
  ): Promise<T> {
    return this.deps.storage.contentBodies.offloadMetadataBodies(
      contentEntityId,
      metadata,
    );
  }
}
