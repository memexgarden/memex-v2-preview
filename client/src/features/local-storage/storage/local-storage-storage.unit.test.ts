// @vitest-environment happy-dom
import { AgentChatPreferencesStorage } from "@/features/ai-chat/storage/agent-chat-preferences-storage";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import { LOCAL_LANDING_DEMO_OWNER_USER_ID as userId } from "@app/common/features/demo-mode/types";
import { expect, it } from "vitest";
import { LocalStorageStorage } from "./local-storage-storage";
import { WebChromeLocalStorage } from "./web-chrome-local-storage";
import { WEB_STORAGE_AREA_KEY_PREFIX } from "./types";

// The page in server/database/seed/landing-demo-web-summary.sql.
const pageId = "2e662ff2-5b94-5e7c-b3c7-9e7823d2cd49";

it("keeps a pending browser write when its concurrent read stops", async () => {
  const releaseRead = Promise.withResolvers<void>();
  const releaseWrite = Promise.withResolvers<void>();
  const submitted = Promise.withResolvers<void>();
  class HeldBrowserArea extends WebChromeLocalStorage {
    override async get(key: string) {
      await releaseRead.promise;
      return super.get(key);
    }
    override async set(values: Record<string, unknown>) {
      submitted.resolve();
      await releaseWrite.promise;
      return super.set(values);
    }
  }
  const area = new HeldBrowserArea({ storage: window.localStorage });
  const preferences = new AgentChatPreferencesStorage({ storage: area });
  const storage = new LocalStorageStorage({ storage: area });
  const controller = new AbortController();
  const key = WEB_STORAGE_AREA_KEY_PREFIX + userId;
  try {
    const pending = runRpcRead(
      preferences.readDebugAskAIFlag(),
      controller.signal,
    );
    const write = storage.setItem(userId, pageId);
    await submitted.promise;
    controller.abort();
    await expect(pending).rejects.toBe(controller.signal.reason);
    expect(window.localStorage.getItem(key)).toBeNull();
    releaseWrite.resolve();
    await write;
    expect(window.localStorage.getItem(key)).toBe(JSON.stringify(pageId));
  } finally {
    releaseWrite.resolve();
    releaseRead.resolve();
    window.localStorage.removeItem(key);
  }
});
