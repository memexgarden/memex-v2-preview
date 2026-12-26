import { expect, it, vi } from "vitest";
import type { MemexEditorRef } from "@/features/editor/types";
import { buildTestEntitlements } from "@/features/global-ui-state/ui/test-fixtures/content-script-harness";
import { runOnTestServer } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { isChatModelLoadingFor } from "../utils/ai-chat-model-picker";
import { setupChatAccounts } from "./test-fixtures/ai-chat-accounts-app";

runOnTestServer();

const QUESTION = "What does Steve Jobs say first?";
const question = {
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: QUESTION }] }],
};

it("sends a message that was confirmed before the settings have loaded", async () => {
  const app = await setupChatAccounts({
    entitlements: buildTestEntitlements(),
  });
  const { globalLogic, server } = app;
  // The preparation of each message logs how long it took.
  vi.spyOn(app.services.logger, "warn").mockReturnValue();
  await app.modules.auth.initialize();
  const settingsRead = app.holdNext("memex_get_current_user_boot_bundle");
  const pageLoaded = globalLogic.refreshGlobalState();
  await settingsRead.reached;
  const { logic, opened } = app.showChat();
  const isModelLoading = () =>
    isChatModelLoadingFor(
      logic.getViewSource({
        state: logic.state,
        storedAiChatSettings:
          globalLogic.plugins.settings.state.settings?.aiChat,
        userEntitlements: globalLogic.state.user?.entitlements,
      }),
    );
  await vi.waitFor(() =>
    expect(logic.state.defaultChatSelection).toBeDefined(),
  );
  // Without the wait, the chat ends its own load in this time.
  await new Promise((resolve) => setTimeout(resolve, 100));
  const [draft] = logic.state.messages;
  globalLogic.registerEditor(logic.getEditorCacheId(String(draft.id)), {
    isReady: () => true,
    isEmpty: () => false,
    getEditorJSONState: () => question,
    setContent: () => {},
  } as unknown as MemexEditorRef);

  logic.composer.confirmMessage(draft, {
    index: 0,
    isLastMessage: true,
    debugAskAIEnabled: false,
  });
  expect(isModelLoading()).toBe(true);
  settingsRead.release();
  await Promise.all([pageLoaded, opened]);

  expect(isModelLoading()).toBe(false);
  await vi.waitFor(() => expect(server.runs).toHaveLength(1));
  expect(server.runs[0].request.input).toEqual({
    type: "text",
    text: QUESTION,
  });
  expect(logic.state.sendMessageError).toBeNull();
}, 30_000);
