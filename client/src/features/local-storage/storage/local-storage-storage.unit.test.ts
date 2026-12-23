import { MockWebExtAPIs } from "@/features/app-runtime/utils/web-ext-apis-mock";
import { LocalStorageStorage } from "@/features/local-storage/storage/local-storage-storage";
import { LOCAL_LANDING_DEMO_OWNER_USER_ID as userId } from "@app/common/features/demo-mode/types";
import { describe, expect, it } from "vitest";

// The page in server/database/seed/landing-demo-web-summary.sql.
const pageId = "2e662ff2-5b94-5e7c-b3c7-9e7823d2cd49";

describe("Local storage read ownership", () => {
  it("keeps a submitted browser write when its concurrent read stops", async () => {
    const browser = new MockWebExtAPIs();
    const storage = new LocalStorageStorage({ storage: browser.storage.local });
    const controller = new AbortController();
    const pending = storage.getItem(userId, { signal: controller.signal });
    const write = storage.setItem(userId, pageId);
    controller.abort();
    await expect(pending).rejects.toBe(controller.signal.reason);
    await write;
    expect(browser.getMockStorage()[userId]).toBe(pageId);
  });
});
