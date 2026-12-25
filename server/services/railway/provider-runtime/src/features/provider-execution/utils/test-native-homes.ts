import { ObjectStorageService } from "@app/common/features/object-storage/services/object-storage-service";
import { RuntimeEncryption } from "../../core/utils/encryption";
import { NativeStateHomeManager } from "../../provider-state/utils/native-state-home";
import { ObjectStorageNativeStateCheckpointStore } from "../../provider-state/utils/object-storage-state-checkpoint-store";

/** The real homes. Their saved state goes to the object storage behind `fetch`. */
export const openHomes = (fetch: typeof globalThis.fetch) =>
  new NativeStateHomeManager(
    new ObjectStorageNativeStateCheckpointStore(
      (signal) =>
        new ObjectStorageService({
          publicOrigin: "http://storage.test",
          serviceKey: "key",
          fetch: (input, init) => fetch(input, { ...init, signal }),
        }),
      new RuntimeEncryption("native-homes-test"),
    ),
  );
