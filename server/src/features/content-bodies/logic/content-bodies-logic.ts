import type { BackendStorageModules } from "~/features/core/storage/types";

export class ContentBodiesLogic {
  constructor(
    private readonly deps: {
      storage: Pick<BackendStorageModules, "contentBodies">;
    },
  ) {}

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
