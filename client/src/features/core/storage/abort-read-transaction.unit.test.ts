import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import { LOCAL_LANDING_DEMO_OWNER_USER_ID as userId } from "@app/common/features/demo-mode/types";
import { PromptTemplatesIndexedDbStorage } from "@/features/prompt-templates/storage/prompt-templates-indexed-db-storage";
import { describe, expect, it, vi } from "vitest";
import { abortReadTransaction } from "./abort-read-transaction";

describe("IndexedDB read cancellation", () => {
  it("aborts only active read transactions", () => {
    const owner = new AbortController();
    const active = Object.assign(new EventTarget(), { abort: vi.fn() });
    const complete = Object.assign(new EventTarget(), { abort: vi.fn() });
    abortReadTransaction(active, owner.signal);
    abortReadTransaction(complete, owner.signal);
    complete.dispatchEvent(new Event("complete"));
    owner.abort();
    expect(active.abort).toHaveBeenCalledOnce();
    expect(complete.abort).not.toHaveBeenCalled();
  });

  it("does not open a template cursor or return empty rows after cancellation", async () => {
    const getIndexedDBFactory = vi.fn(() => undefined);
    const storage = new PromptTemplatesIndexedDbStorage({
      getIndexedDBFactory,
    });
    const owner = new AbortController();
    owner.abort();
    await expect(
      runRpcRead(storage.getRowsForUser(userId), owner.signal),
    ).rejects.toBe(owner.signal.reason);
    expect(getIndexedDBFactory).not.toHaveBeenCalled();
  });
});
