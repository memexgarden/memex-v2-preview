import { SaveOutboxStorage } from "@/features/save-outbox/storage/save-outbox-storage";
import type { QueuedSaveRequest } from "@/features/save-outbox/storage/types";

// Each test gets an isolated, already created store. Reads return copies,
// and writes become visible only when the transaction completes.
export function createOutbox() {
  const rows = new Map<string, QueuedSaveRequest>();
  const deletedIds: string[] = [];
  const reads: string[] = [];
  const database = {
    transaction() {
      const operations: Array<() => void> = [];
      const read = <T>(value: () => T) => {
        const request: { result?: T; onsuccess?: () => void } = {};
        operations.push(() => {
          request.result = structuredClone(value());
          request.onsuccess?.();
        });
        return request;
      };
      const transaction = {
        oncomplete: undefined as (() => void) | undefined,
        objectStore: () => ({
          put(row: QueuedSaveRequest) {
            const copy = structuredClone(row);
            operations.push(() => rows.set(copy.id, copy));
          },
          delete(id: string) {
            operations.push(() => {
              rows.delete(id);
              deletedIds.push(id);
            });
          },
          get: (id: string) => read(() => rows.get(id)),
          index: (key: keyof QueuedSaveRequest) => ({
            getAll(value: string) {
              reads.push(value);
              return read(() =>
                [...rows.values()].filter((row) => row[key] === value),
              );
            },
          }),
        }),
      };
      queueMicrotask(() => {
        for (const run of operations) run();
        transaction.oncomplete?.();
      });
      return transaction;
    },
  };
  const factory: Pick<IDBFactory, "open"> = {
    open() {
      const request = new EventTarget() as IDBOpenDBRequest;
      Object.defineProperty(request, "result", { value: database });
      request.addEventListener("success", (event) =>
        request.onsuccess?.(event),
      );
      queueMicrotask(() => request.dispatchEvent(new Event("success")));
      return request;
    },
  };
  return {
    storage: new SaveOutboxStorage({
      getIndexedDB: () => factory as IDBFactory,
    }),
    rows: () => structuredClone([...rows.values()]),
    deletedIds,
    reads,
  };
}
