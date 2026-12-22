import {
  createObsidianPullImportLogic,
  createObsidianRuntime,
} from "@/features/core/live/create-obsidian-dependencies";
import {
  Editor,
  Notice,
  Plugin,
  type TAbstractFile,
  normalizePath,
} from "obsidian";
import { MemexObsidianSettingTab } from "./pull-import-settings-tab";
import { ResultCardRenderChild } from "./result-card-render-child";
import { ObsidianSidebarSessionCache } from "./sidebar-session-cache";
import { ObsidianAuthSessionLogic } from "./obsidian-auth-session-logic";
import { MEMEX_OBSIDIAN_VIEW_TYPE, MemexSidebarView } from "./view";
import { isSupportedExternalUrl } from "@/features/obsidian/services/obsidian-external-url-service";
import { getObsidianColorTheme } from "./theme";
import {
  formatDroppedMemexResultCardCodeBlock,
  getEditorPositionAfterInsertedText,
  MEMEX_RESULT_CARD_CODE_BLOCK_LANGUAGE,
  MEMEX_RESULT_CARD_DRAG_MIME_TYPE,
} from "@/features/obsidian/utils/result-card-format";
import { getMemexAuthClient } from "@/features/core/live/setup/database-client";
import { toAuthSessionPayload } from "@/features/auth/utils/memex-auth-payload";
import {
  DEFAULT_SETTINGS,
  type MemexObsidianSettings,
  type PullImportRuleSettings,
  type PullImportSettings,
} from "./pull-import-definitions";
import {
  ObsidianPullImportAuthRequiredError,
  type ObsidianPullImportLogic,
  type PullImportRunResult,
} from "./obsidian-pull-import-logic";
import {
  createDefaultPullImportRule,
  normalizeMemexObsidianSettings,
} from "./pull-import-settings";
import { ObsidianAuthSessionStorage } from "./storage/obsidian-auth-session-storage";
import { ObsidianSettingsStorage } from "./storage/settings";
import {
  ObsidianAuthService,
  type ObsidianAuthServiceInterface,
} from "@/features/obsidian/services/obsidian-auth-service";
import { InMemoryErrorHandlingService } from "@/features/error-handling/services/in-memory-error-handling-service";
import {
  buildCallbackUrlFromProtocolParams,
  OAUTH_PROTOCOL_ACTION,
} from "./oauth-protocol-callback";

const OAUTH_LOGIN_PROVIDER = "google";

function showNotice(message: string): Notice {
  return new Notice(message);
}

export default class MemexObsidianPlugin extends Plugin {
  public settings: MemexObsidianSettings = DEFAULT_SETTINGS;
  private readonly settingsStorage = new ObsidianSettingsStorage(this);
  private readonly runtime = createObsidianRuntime({
    resolveRuntimeUrl: (path) => this.resolveRuntimeUrl(path),
    initialTheme: getObsidianColorTheme(),
  });
  private readonly sidebarSessionCache = new ObsidianSidebarSessionCache({
    runtime: this.runtime,
    startLoginFlow: async () => {
      await this.startLoginFlow();
    },
    openExternalUrl: async (url) => {
      if (!isSupportedExternalUrl(url)) {
        return;
      }
      try {
        await this.runtime.externalUrls.openInHost(url);
      } catch (error) {
        showNotice("Could not open external URL.");
        this.errorHandling.captureError(error, {
          context: "Open external URL in Obsidian",
          errorClass: "red",
        });
      }
    },
  });
  private authSessionLogic: ObsidianAuthSessionLogic | null = null;
  private authService: ObsidianAuthServiceInterface | null = null;
  private stopAuthSessionSync: (() => void) | null = null;
  private pullImportLogic: ObsidianPullImportLogic | null = null;
  private readonly errorHandling = new InMemoryErrorHandlingService();

  private resolveRuntimeUrl(path: string): string | null {
    const adapter = this.app.vault?.adapter;
    const pluginDir = this.manifest?.dir;
    if (adapter?.getResourcePath == null || !pluginDir) {
      return null;
    }

    const normalizedPath = normalizePath(
      `${pluginDir}/${path.startsWith("/") ? path.slice(1) : path}`,
    );
    return adapter.getResourcePath(normalizedPath);
  }

  async onload(): Promise<void> {
    this.syncObsidianTheme();
    this.registerStartupThemeSync();
    await this.loadSettings();
    const authSessionLogic = this.getAuthSessionLogic();
    await authSessionLogic.restoreSession();
    this.stopAuthSessionSync = authSessionLogic.startSync();
    await authSessionLogic.syncCurrentSession();
    const pullImportLogic = createObsidianPullImportLogic({
      app: this.app,
      getSettings: () => this.settings.pullImport,
      updateSettings: (settings) => this.updatePullImportSettings(settings),
    });
    this.pullImportLogic = pullImportLogic;
    await pullImportLogic.initialize();
    this.configurePullImportPolling();
    if (this.settings.pullImport.enabled) {
      void this.runPullImport({ silent: true });
    }

    this.registerView(
      MEMEX_OBSIDIAN_VIEW_TYPE,
      (leaf) =>
        new MemexSidebarView(leaf, this.runtime, this.sidebarSessionCache),
    );

    this.addSettingTab(
      new MemexObsidianSettingTab(this.app, this, () =>
        pullImportLogic.getVaultFolderPaths(),
      ),
    );

    this.addCommand({
      id: "toggle-memex-sidebar",
      name: "Toggle Memex Sidebar",
      callback: () => {
        void this.toggleSidebar();
      },
    });

    this.addCommand({
      id: "memex-login-with-browser",
      name: "Login with Memex",
      callback: () => {
        void this.startLoginFlow();
      },
    });

    this.addCommand({
      id: "memex-run-pull-import",
      name: "Run Memex Pull Import",
      callback: () => {
        void this.runPullImportNow();
      },
    });

    this.registerEvent(
      this.app.workspace.on("editor-drop", (event, editor) => {
        void this.handleEditorDrop(event, editor);
      }),
    );

    this.registerEvent(
      this.app.workspace.on("css-change", () => {
        this.syncObsidianTheme();
      }),
    );

    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        void this.handlePullImportVaultRename(file, oldPath);
      }),
    );

    this.registerObsidianProtocolHandler(OAUTH_PROTOCOL_ACTION, (params) => {
      void this.handleProtocolCallback(params);
    });

    this.registerMarkdownCodeBlockProcessor(
      MEMEX_RESULT_CARD_CODE_BLOCK_LANGUAGE,
      (source, el, context) => {
        const child = new ResultCardRenderChild(el, this, this.runtime, source);
        context.addChild(child);
      },
    );
  }

  private syncObsidianTheme(): void {
    this.runtime.setHostColorTheme(getObsidianColorTheme());
  }

  private registerStartupThemeSync(): void {
    this.app.workspace.onLayoutReady?.(() => {
      this.syncObsidianTheme();
    });

    const requestAnimationFrameId = window.requestAnimationFrame(() => {
      this.syncObsidianTheme();
    });
    this.register(() => {
      window.cancelAnimationFrame(requestAnimationFrameId);
    });

    const timeoutIds = [0, 100, 500].map((delay) =>
      window.setTimeout(() => {
        this.syncObsidianTheme();
      }, delay),
    );
    this.register(() => {
      timeoutIds.forEach((timeoutId) => {
        window.clearTimeout(timeoutId);
      });
    });
  }

  private configurePullImportPolling(): void {
    const intervalId = this.pullImportLogic?.configurePolling(() => {
      void this.runPullImport({ silent: true });
    });

    if (intervalId != null) {
      this.registerInterval(intervalId);
    }
  }

  private async runPullImport(params: {
    silent: boolean;
  }): Promise<PullImportRunResult | null> {
    if (this.pullImportLogic == null) {
      return null;
    }

    try {
      if ((await this.getAuthService().getSession()) == null) {
        throw new ObsidianPullImportAuthRequiredError();
      }

      return await this.pullImportLogic.runOnce();
    } catch (error) {
      if (error instanceof ObsidianPullImportAuthRequiredError) {
        if (!params.silent) {
          showNotice("Sign in to Memex to run a pull import.");
        }
        return null;
      }

      this.runtime.logger.warn("[Memex Obsidian] Pull import failed", {
        error,
      });
      if (!params.silent) {
        throw error;
      }
      return null;
    }
  }

  private async handlePullImportVaultRename(
    file: TAbstractFile,
    oldPath: string,
  ): Promise<void> {
    const didUpdate =
      (await this.pullImportLogic?.handleVaultRename(file, oldPath)) ?? false;
    if (didUpdate) {
      this.configurePullImportPolling();
    }
  }

  async onunload(): Promise<void> {
    this.pullImportLogic?.stopPolling();
    this.stopAuthSessionSync?.();
    this.stopAuthSessionSync = null;
    this.sidebarSessionCache.dispose();
    await this.runtime.dispose();
    this.app.workspace
      .getLeavesOfType(MEMEX_OBSIDIAN_VIEW_TYPE)
      .forEach((leaf) => leaf.detach());
  }

  async loadSettings(): Promise<void> {
    const loaded = await this.settingsStorage.load();
    this.settings = normalizeMemexObsidianSettings(loaded);
  }

  async saveSettings(): Promise<void> {
    await this.settingsStorage.save(this.settings);
  }

  async updatePullImportSettings(
    pullImport: PullImportSettings,
  ): Promise<void> {
    const wasEnabled = this.settings.pullImport.enabled;
    this.settings = normalizeMemexObsidianSettings({
      ...this.settings,
      pullImport,
    });
    await this.saveSettings();
    this.configurePullImportPolling();
    if (!wasEnabled && this.settings.pullImport.enabled) {
      void this.runPullImport({ silent: true });
    }
  }

  async addPullImportRule(): Promise<void> {
    await this.updatePullImportSettings({
      ...this.settings.pullImport,
      rules: [...this.settings.pullImport.rules, createDefaultPullImportRule()],
    });
  }

  async removePullImportRule(ruleId: string): Promise<void> {
    await this.updatePullImportSettings({
      ...this.settings.pullImport,
      rules: this.settings.pullImport.rules.filter(
        (rule) => rule.id !== ruleId,
      ),
    });
  }

  async updatePullImportRule(
    ruleId: string,
    patch: Partial<PullImportRuleSettings>,
  ): Promise<void> {
    await this.updatePullImportSettings({
      ...this.settings.pullImport,
      rules: this.settings.pullImport.rules.map((rule) =>
        rule.id === ruleId ? { ...rule, ...patch } : rule,
      ),
    });
  }

  async runPullImportNow(): Promise<void> {
    try {
      const result = await this.runPullImport({ silent: false });
      if (result == null) {
        return;
      }

      if (result.initializedCursor) {
        showNotice("Memex pull imports will start with new items from now.");
        return;
      }

      showNotice(
        `Memex pull import complete. Imported ${result.importedCount}, skipped ${result.skippedCount}.`,
      );
    } catch (error) {
      showNotice(
        error instanceof Error
          ? `Memex pull import failed: ${error.message}`
          : "Memex pull import failed.",
      );
    }
  }

  async toggleSidebar(): Promise<void> {
    const existingLeaves = this.app.workspace.getLeavesOfType(
      MEMEX_OBSIDIAN_VIEW_TYPE,
    );
    if (existingLeaves.length > 0) {
      existingLeaves.forEach((leaf) => leaf.detach());
      return;
    }

    const leaf =
      this.app.workspace.getRightLeaf(false) ??
      this.app.workspace.getLeaf(false);

    if (!leaf) {
      showNotice("Could not open Memex sidebar leaf.");
      return;
    }

    await leaf.setViewState({
      type: MEMEX_OBSIDIAN_VIEW_TYPE,
      active: true,
    });
    await this.app.workspace.revealLeaf(leaf);
  }

  async ensureSidebarOpen(): Promise<void> {
    const existingLeaves = this.app.workspace.getLeavesOfType(
      MEMEX_OBSIDIAN_VIEW_TYPE,
    );
    if (existingLeaves.length > 0) {
      await this.app.workspace.revealLeaf(existingLeaves[0]);
      return;
    }

    const leaf =
      this.app.workspace.getRightLeaf(false) ??
      this.app.workspace.getLeaf(false);

    if (!leaf) {
      showNotice("Could not open Memex sidebar leaf.");
      return;
    }

    await leaf.setViewState({
      type: MEMEX_OBSIDIAN_VIEW_TYPE,
      active: true,
    });
    await this.app.workspace.revealLeaf(leaf);
  }

  async openSearchNotesInSidebar(params: {
    contentEntityId: string;
    title: string;
  }): Promise<void> {
    await this.ensureSidebarOpen();
    const sidebarView = this.app.workspace.getLeavesOfType(
      MEMEX_OBSIDIAN_VIEW_TYPE,
    )[0]?.view;

    if (!(sidebarView instanceof MemexSidebarView)) {
      return;
    }

    sidebarView.openSearchNotes(params);
  }

  async startLoginFlow(): Promise<void> {
    try {
      const authUrl = await this.runtime.startOAuthLogin();
      if (!authUrl) {
        showNotice("Could not generate Memex login URL.");
        return;
      }

      window.open(authUrl, "_blank", "noopener,noreferrer");
      showNotice("Opened Memex login in your browser.");
    } catch (error) {
      showNotice(
        error instanceof Error
          ? `Memex login failed: ${error.message}`
          : "Memex login failed.",
      );
    }
  }

  private async completeOAuthFromCallbackUrl(
    callbackUrl: string,
  ): Promise<void> {
    try {
      await this.runtime.completeOAuthFromCallbackUrl(
        callbackUrl,
        OAUTH_LOGIN_PROVIDER,
      );
      await this.getAuthSessionLogic().syncCurrentSession();
      showNotice("Memex login complete.");
    } catch (error) {
      showNotice(
        error instanceof Error
          ? `OAuth callback failed: ${error.message}`
          : "OAuth callback failed.",
      );
    }
  }

  private async handleProtocolCallback(
    params: Record<string, string>,
  ): Promise<void> {
    const callbackUrl = buildCallbackUrlFromProtocolParams(params);
    if (!callbackUrl) {
      showNotice("Missing callback params in obsidian://memex-auth URL.");
      return;
    }
    await this.completeOAuthFromCallbackUrl(callbackUrl);
  }

  async openExternalUrl(url: string): Promise<void> {
    try {
      const workspaceOpenUrl = this.app.workspace.openUrl;
      if (workspaceOpenUrl != null) {
        await workspaceOpenUrl.call(this.app.workspace, url);
        return;
      }
      if (!(await this.runtime.externalUrls.openInHost(url))) {
        showNotice("Could not open external URL.");
      }
    } catch (error) {
      showNotice("Could not open external URL.");
      this.errorHandling.captureError(error, {
        context: "Open external URL in Obsidian",
        errorClass: "red",
      });
    }
  }

  private async handleEditorDrop(
    event: DragEvent,
    editor: Editor,
  ): Promise<void> {
    if (event.defaultPrevented) {
      return;
    }

    const resultCardCodeBlock = event.dataTransfer?.getData(
      MEMEX_RESULT_CARD_DRAG_MIME_TYPE,
    );
    if (resultCardCodeBlock?.trim()) {
      event.preventDefault();
      const insertAt = editor.getCursor();
      const insertedText =
        formatDroppedMemexResultCardCodeBlock(resultCardCodeBlock);
      editor.replaceRange(insertedText, insertAt);
      editor.setCursor(
        getEditorPositionAfterInsertedText(insertAt, insertedText),
      );
      return;
    }

    const rawData = event.dataTransfer?.getData(
      "application/x-memex-reference",
    );
    if (!rawData) {
      return;
    }

    const parsed = this.parseMemexReferenceDragData(rawData);
    if (parsed == null) {
      return;
    }

    event.preventDefault();

    const insertionText = await this.resolveDroppedReferenceText(
      parsed.contentId,
    );
    editor.replaceRange(insertionText, editor.getCursor());
  }

  private parseMemexReferenceDragData(
    rawData: string,
  ): { contentId: string } | null {
    try {
      const parsed = JSON.parse(rawData) as { contentId?: string };
      if (!parsed.contentId) {
        return null;
      }
      return { contentId: parsed.contentId };
    } catch {
      return null;
    }
  }

  private async resolveDroppedReferenceText(
    contentId: string,
  ): Promise<string> {
    return `[[memex:${contentId}]]`;
  }

  private getAuthSessionLogic(): ObsidianAuthSessionLogic {
    if (this.authSessionLogic == null) {
      this.authSessionLogic = new ObsidianAuthSessionLogic({
        storage: new ObsidianAuthSessionStorage(this.app.secretStorage),
        authService: this.getAuthService(),
        onWarning: (message, error) => {
          this.runtime.logger.warn("[Memex Obsidian] Authentication warning", {
            diagnostic: message,
            error,
          });
        },
      });
    }

    return this.authSessionLogic;
  }

  private getAuthService(): ObsidianAuthServiceInterface {
    if (this.authService == null) {
      this.authService = new ObsidianAuthService({
        auth: getMemexAuthClient(),
        toAuthSessionPayload,
      });
    }

    return this.authService;
  }
}
