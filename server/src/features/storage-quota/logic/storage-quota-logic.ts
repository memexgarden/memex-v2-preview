import { Logic } from "@app/common/features/core/logic/logic";
import type { StorageQuotaStorage } from "../storage/storage-quota-storage";
import type { StorageQuotaRequest } from "../types";

type StorageQuotaLogicDeps = {
  storage: { storageQuota: Pick<StorageQuotaStorage, "apply"> };
};

export class StorageQuotaLogic extends Logic<
  StorageQuotaLogicDeps,
  Record<string, never>
> {
  constructor(deps: StorageQuotaLogicDeps) {
    super({ deps, initialState: {} });
  }

  async execute(request: StorageQuotaRequest) {
    const result = await this.deps.storage.storageQuota.apply(request);
    if (
      !result ||
      typeof result !== "object" ||
      Array.isArray(result) ||
      typeof result.status !== "string"
    ) {
      throw new Error("Invalid storage quota response");
    }
    return result;
  }
}
