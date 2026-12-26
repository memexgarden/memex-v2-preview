import { describe, expect, it, vi } from "vitest";
import { InitializationCancelledError } from "@app/common/features/core/logic/logic";
import { AI_CHAT_AUTO_MODEL_ID } from "@app/common/features/ai-chat/types";
import { createStoredReferenceToken } from "@app/common/features/core/utils/ai/reference-tokens";
import { holdCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import {
  OTHER_MODEL,
  setupChatAccounts,
} from "./test-fixtures/ai-chat-accounts-app";
import {
  PROVIDER_CONNECTION,
  PROVIDER_CONNECTION_ID,
  PROVIDER_MODEL_ID,
} from "./test-fixtures/ai-chat-stream-lifecycle-fixtures";
import { steveJobsDConferenceLocalhostUserMessage } from "./test-fixtures/steve-jobs-d-conference-localhost-copy";

const THREAD_READ = "get_accessible_chat_thread_with_references";
const CITATION_READ = "get_content_entities";
const CATALOG_READ = "list_available_openrouter_models";

async function storedModelIds(
  app: Awaited<ReturnType<typeof setupChatAccounts>>,
) {
  const config = await app.storedChatConfig(app.first.user.id);
  return config?.providerRuntime?.connections[
    PROVIDER_CONNECTION_ID
  ].availableModels.map((model) => model.id);
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 50));

describe(
  "AIChatLogic reads when the thread changes",
  { timeout: 30_000 },
  () => {
    it("looks up no citations of a thread that is not open any more", async () => {
      const { openChat, first, holdNext, paths, saveThread } =
        await setupChatAccounts();
      const cited = await saveThread(
        first,
        createStoredReferenceToken(crypto.randomUUID()),
      );
      const next = await saveThread();
      const logic = await openChat();
      const read = holdNext(THREAD_READ);
      const leaving = logic.loadThread(cited);
      await read.reached;
      await logic.loadThread(next);
      paths.length = 0;
      read.release();
      await leaving;
      await settled();

      expect(paths).not.toContain(CITATION_READ);
      expect(logic.state).toMatchObject({
        threadId: next,
        threadLoadState: "success",
      });
    });

    it("keeps the new chat when the thread read before it ends late", async () => {
      const { openChat, holdNext, saveThread } = await setupChatAccounts();
      const threadId = await saveThread();
      const logic = await openChat();
      const read = holdNext(THREAD_READ);
      const loading = logic.loadThread(threadId);
      await read.reached;
      await logic.createNewThread();
      read.release();
      await loading;

      expect(logic.state.threadId).toBeUndefined();
      expect(logic.state.threadLoadState).toBe("pristine");
    });

    it("shows no links that arrive after the thread changed or the menu closed", async () => {
      const { openChat, cloud, saveThread } = await setupChatAccounts();
      const links = holdCloudCalls(cloud, "list-shared-library-entry-links");
      const threadId = await saveThread();
      const logic = await openChat();
      await logic.loadThread(threadId);
      const answer = {
        links: [{ contentId: threadId, accessMode: "public_link" }],
      };
      logic.openShareDropdown();
      const first = await links.next();
      await logic.createNewThread();
      expect(logic.state.sharedThreadLinksLoadState).toBe("success");
      logic.openShareDropdown();
      const second = await links.next(1);
      logic.closeShareDropdown();
      first.reply.resolve(answer);
      second.reply.resolve(answer);
      await settled();

      expect(logic.state.sharedThreadLinks).toEqual([]);
      expect(logic.state.sharedThreadLinksLoadState).toBe("success");
    });

    it("discovers no models when the thread changes during the account read", async () => {
      const { openChat, server } = await setupChatAccounts();
      const logic = await openChat();
      const accounts = server.holdNext("connections");
      const refreshing =
        logic.modelSelection.refreshSelectedModelMetadata("codex");
      await accounts.reached;
      await logic.createNewThread();
      accounts.release();
      await refreshing;

      expect(server.requests).not.toContain("refresh");
      expect(logic.state.providerRuntimeModelsLoadState).toBe("success");
    });

    it("gives the new chat no provider account from a send in the chat before it", async () => {
      const { openChat, globalLogic, server } = await setupChatAccounts();
      const logic = await openChat();
      // The event chooses an account without a model. Its draft is empty, so
      // it sends nothing.
      await globalLogic.events.emit({
        type: "sendAgentChatMessage",
        providerRuntimeConnectionId: PROVIDER_CONNECTION_ID,
      });
      const selection = server.holdNext("selection");
      const sending = logic.sendMessage(1, {
        queuedContent: steveJobsDConferenceLocalhostUserMessage.content,
        bypassAuthGate: true,
        bypassClientActionGate: true,
      });
      await selection.reached;
      const opening = logic.createNewThread();
      selection.release();
      await Promise.all([opening, sending]);

      expect(logic.state.threadRuntime).toBeUndefined();
      expect(server.requests).not.toContain("executions");
    });
  },
);

describe(
  "AIChatLogic reads when the model changes",
  { timeout: 30_000 },
  () => {
    it("keeps the chosen model when the default model arrives late", async () => {
      const { openChat, server } = await setupChatAccounts();
      const logic = await openChat();
      await logic.modelSelection.refreshSelectedModelMetadata("codex");
      // Without a chosen model, the chat asks the server for the default.
      await logic.modelSelection.selectModel(AI_CHAT_AUTO_MODEL_ID);
      await logic.createNewThread();
      const selection = server.holdNext("selection");
      const loading = logic.modelSelection.refreshProviderRuntimeConnection();
      await selection.reached;
      await logic.modelSelection.selectModel(
        `provider-runtime:codex:${OTHER_MODEL.id}`,
      );
      selection.release();
      await loading;

      expect(logic.state.modelPreferenceError).toBeNull();
      expect(logic.state.providerRuntimeModelId).toBe(OTHER_MODEL.id);
    });

    it("saves the chosen model when the chat closes at once", async () => {
      const app = await setupChatAccounts();
      const logic = await app.openChat();
      await logic.modelSelection.refreshSelectedModelMetadata("codex");
      const chosen = `provider-runtime:codex:${OTHER_MODEL.id}`;
      const userId = app.first.user.id;
      const before = await app.storedChatConfig(userId);
      expect(before?.selectedModelId).not.toBe(chosen);
      const choosing = logic.modelSelection.selectModel(chosen);
      logic.cleanup();
      await choosing;

      const after = await app.storedChatConfig(userId);
      expect(after?.selectedModelId).toBe(chosen);
    });
  },
);

describe(
  "AIChatLogic reads when the account changes",
  { timeout: 30_000 },
  () => {
    it("ignores the old thread failure after closing and reopening during initialization", async () => {
      const app = await setupChatAccounts();
      const threadId = await app.saveThread();
      const logic = await app.openChat();
      await logic.loadThread(threadId);
      await logic.cleanup();

      const read = app.holdNext(THREAD_READ);
      const opening = expect(logic.initialize()).rejects.toBeInstanceOf(
        InitializationCancelledError,
      );
      await read.reached;
      await logic.cleanup();
      await opening;
      await logic.initialize();
      read.fail(new Error("Previous thread read failed"));
      await settled();
      expect(logic.state).toMatchObject({
        threadId,
        initializeState: "success",
        threadLoadState: "success",
        threadLoadError: null,
      });
      expect(app.capturedErrors).toEqual([]);
    });

    it("reads the thread again for the next account", async () => {
      const app = await setupChatAccounts();
      const threadId = await app.saveThread(app.second);
      const logic = await app.openChat();
      const read = app.holdNext(THREAD_READ);
      void logic.loadThread(threadId);
      await read.reached;
      await app.signIn(app.second);
      read.release();

      await vi.waitFor(() =>
        expect(logic.state.threadLoadState).toBe("success"),
      );
      expect(logic.state.threadId).toBe(threadId);
    });

    it("reads the thread again when the next account signs in after a sign-out", async () => {
      const app = await setupChatAccounts();
      const threadId = await app.saveThread(app.second);
      let threadInAddress: string | undefined;
      const logic = await app.openChat({
        onAgentSessionChange: (id) => {
          threadInAddress = id;
        },
      });
      const read = app.holdNext(THREAD_READ);
      void logic.loadThread(threadId);
      await read.reached;
      await app.signOut();
      read.release();
      await settled();
      expect(logic.state.threadLoadState).toBe("pristine");
      // A reload of the page before the sign-in still finds the thread.
      expect(threadInAddress).toBe(threadId);
      await app.signIn(app.second);

      await vi.waitFor(() =>
        expect(logic.state.threadLoadState).toBe("success"),
      );
      expect(logic.state.threadId).toBe(threadId);
    });

    it("follows the account that signs in after the chat opened", async () => {
      const app = await setupChatAccounts();
      const threadId = await app.saveThread(app.second);
      const logic = await app.openChat({ signedOut: true });
      await app.signIn(app.first);
      const read = app.holdNext(THREAD_READ);
      void logic.loadThread(threadId);
      await read.reached;
      await app.signIn(app.second);
      read.release();

      await vi.waitFor(() =>
        expect(logic.state.threadLoadState).toBe("success"),
      );
      expect(logic.state.threadId).toBe(threadId);
    });

    it("continues a thread read when the first sign-in ends during it", async () => {
      const app = await setupChatAccounts();
      const threadId = await app.saveThread();
      const logic = await app.openChat({ signedOut: true });
      // The server already has the session, and the page learns of it later.
      const profile = app.holdNext("memex_get_page_user_profile");
      const signingIn = app.signIn(app.first);
      await profile.reached;
      const read = app.holdNext(THREAD_READ);
      const loading = logic.loadThread(threadId);
      await read.reached;
      profile.release();
      await signingIn;
      read.release();
      await loading;

      expect(app.paths.filter((path) => path === THREAD_READ)).toHaveLength(1);
      expect(logic.state.threadLoadState).toBe("success");
    });

    it("shows no catalog of the account that signed out", async () => {
      const app = await setupChatAccounts();
      const logic = await app.openChat();
      const catalog = app.holdNext(CATALOG_READ);
      await logic.modelSelection.refreshSelectedModelMetadata("openrouter");
      const request = await catalog.reached;
      await app.signOut();
      catalog.release();
      await settled();

      expect(request.signal.aborted).toBe(true);
      expect(logic.state.availableModels).toEqual([]);
      expect(logic.state.availableModelsLoadState).toBe("pristine");
    });

    it("reads no catalog after a refresh that the account before it started", async () => {
      const app = await setupChatAccounts();
      const refresh = holdCloudCalls(app.cloud, "refresh-openrouter-models");
      const logic = await app.openChat();
      await logic.modelSelection.refreshSelectedModelMetadata("openrouter");
      const request = await refresh.next();
      await app.signOut();
      app.paths.length = 0;
      request.reply.resolve({ refreshed: true });
      await settled();

      expect(app.paths).not.toContain(CATALOG_READ);
      expect(logic.state.availableModelsLoadState).toBe("pristine");
    });

    it("stores the models and replaces the old source with the provider default when chat closes during initialization", async () => {
      const app = await setupChatAccounts();
      const logic = await app.openChat();
      await logic.cleanup();
      await app.globalLogic.plugins.settings.updateSettingConfig("aiChat", {
        selectedModelSource: { type: "openrouter" },
        selectedModelId: null,
        providerRuntime: { connectionId: null, connections: {} },
      });
      const before = await app.storedChatConfig(app.first.user.id);
      expect(before?.selectedModelSource).toEqual({ type: "openrouter" });
      const discovery = app.server.holdNext("models");
      const opening = expect(logic.initialize()).rejects.toBeInstanceOf(
        InitializationCancelledError,
      );
      await discovery.reached;
      const closing = logic.cleanup();
      discovery.release();
      await Promise.all([opening, closing]);

      expect(await storedModelIds(app)).toEqual([
        PROVIDER_MODEL_ID,
        OTHER_MODEL.id,
      ]);
      const saved = await app.storedChatConfig(app.first.user.id);
      // The stored default has no device-specific connection or pinned model.
      expect(saved?.selectedModelSource).toBeNull();
      expect(saved?.selectedModelId).toBeNull();
      const reopened = await app.openChat();
      expect(reopened.state.providerRuntimeConnectionId).toBe(
        PROVIDER_CONNECTION_ID,
      );
      expect(reopened.state.providerRuntimeModelId).toBe(PROVIDER_MODEL_ID);
    });

    it("keeps the reopened chat's source when an older refresh finishes", async () => {
      const app = await setupChatAccounts();
      const logic = await app.openChat();
      const previous = { ...PROVIDER_CONNECTION, id: crypto.randomUUID() };
      app.server.answers.connections = { connections: [previous] };
      const discovery = app.server.holdNext("models");
      const loading = logic.modelSelection.refreshProviderRuntimeConnection();
      await discovery.reached;
      await logic.cleanup();
      app.server.answers.connections = { connections: [PROVIDER_CONNECTION] };
      await app.globalLogic.plugins.settings.updateSettingConfig("aiChat", {
        selectedModelId: null,
      });
      await logic.initialize();
      await app.globalLogic.plugins.settings.updateSettingConfig("aiChat", {
        selectedModelSource: { type: "openrouter" },
        selectedModelId: null,
      });
      discovery.release();
      await loading;

      const saved = await app.storedChatConfig(app.first.user.id);
      expect(
        saved?.providerRuntime?.connections[previous.id].availableModels.map(
          (model) => model.id,
        ),
      ).toEqual([PROVIDER_MODEL_ID, OTHER_MODEL.id]);
      expect(saved?.selectedModelSource).toEqual({ type: "openrouter" });
    });

    it("saves no models of the account that signed out", async () => {
      const app = await setupChatAccounts();
      const logic = await app.openChat();
      const models = app.server.holdNext("refresh");
      const refreshing =
        logic.modelSelection.refreshSelectedModelMetadata("codex");
      await models.reached;
      await app.signOut();
      models.release();
      await refreshing;

      expect(await storedModelIds(app)).toEqual([PROVIDER_MODEL_ID]);
    });

    it("saves the discovered models while the account stays", async () => {
      const app = await setupChatAccounts();
      const logic = await app.openChat();
      await logic.modelSelection.refreshSelectedModelMetadata("codex");

      expect(await storedModelIds(app)).toEqual([
        PROVIDER_MODEL_ID,
        OTHER_MODEL.id,
      ]);
    });
  },
);
