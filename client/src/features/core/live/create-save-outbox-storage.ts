import { getRuntimeIndexedDBFactory } from "./indexed-db";
import { SaveOutboxStorage } from "@/features/save-outbox/storage/save-outbox-storage";

export function createSaveOutboxStorage(): SaveOutboxStorage {
  return new SaveOutboxStorage({ getIndexedDB: getRuntimeIndexedDBFactory });
}
