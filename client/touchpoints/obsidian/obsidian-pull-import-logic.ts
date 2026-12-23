import { buildSharedReadPath } from "@app/common/features/core/utils/content/shared-link-url";
import { renderMarkdownTemplate } from "@/features/obsidian/utils/render-markdown-template";
import type { TAbstractFile, TFile } from "obsidian";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import type { ObsidianTimerServiceInterface } from "@/features/obsidian/services/obsidian-timer-service";
import {
  buildDefaultTemplate,
  getGeneratedDefaultTemplatesToUpgrade,
} from "./pull-import-default-templates";
import {
  OBSIDIAN_IMPORT_CONTENT_TYPE_DEFINITIONS,
  type ObsidianImportContentType,
  type PullImportRuleSettings,
  type PullImportSettings,
} from "./pull-import-definitions";
import {
  appendAnnotationMarkdown,
  buildAnnotationAppendMarkdown,
  containsContentIdMarker,
  ensureHiddenContentIdMarker,
  getHiddenAnnotationIdMarker,
  getImportFilePath,
} from "./pull-import-markdown";
import {
  formatTimestampText,
  getAnnotationParentContentId,
  getAnnotationParentUrl,
  getContentSummary,
  getMediaTranscript,
  getTemplateMetadata,
} from "./pull-import-metadata";
import {
  isPullImportAuthRequiredRpcError,
  parseRpcResponse,
  type ObsidianPullImportRpcItem,
  type ObsidianPullImportRpcResponse,
} from "./pull-import-response";
import {
  normalizePath,
  normalizeStringArray,
  type UnknownRecord,
} from "./pull-import-values";
import type {
  ObsidianPullImportStorageInterface,
  ObsidianPullImportStorageRule,
} from "./storage/obsidian-pull-import-storage";
import type { ObsidianVaultStorageInterface } from "./storage/obsidian-vault-storage";

const DEFAULT_POLL_LIMIT = 50;
const AUTH_REQUIRED_MESSAGE =
  "You are not logged in to Memex. Log in to continue Obsidian pull imports.";

export class ObsidianPullImportAuthRequiredError extends Error {
  readonly originalError?: unknown;

  constructor(originalError?: unknown) {
    super(AUTH_REQUIRED_MESSAGE);
    this.name = "ObsidianPullImportAuthRequiredError";
    this.originalError = originalError;
  }
}

export interface PullImportRunResult {
  importedCount: number;
  skippedCount: number;
  nextUpdatedAt: string | null;
  blockedAt: string | null;
  hasMore: boolean;
  initializedCursor: boolean;
}

interface ObsidianPullImportLogicOptions {
  storage: ObsidianPullImportStorageInterface;
  vaultStorage: ObsidianVaultStorageInterface;
  timerService: ObsidianTimerServiceInterface;
  getSettings: () => PullImportSettings;
  updateSettings: (settings: PullImportSettings) => Promise<void>;
  now?: () => Date;
}

export class ObsidianPullImportLogic {
  private readonly storage: ObsidianPullImportStorageInterface;
  private readonly vaultStorage: ObsidianVaultStorageInterface;
  private readonly timerService: ObsidianTimerServiceInterface;
  private readonly getSettings: () => PullImportSettings;
  private readonly updateSettings: (
    settings: PullImportSettings,
  ) => Promise<void>;
  private readonly now: () => Date;
  private isRunning = false;
  private pollingIntervalId: number | null = null;

  constructor(options: ObsidianPullImportLogicOptions) {
    this.storage = options.storage;
    this.vaultStorage = options.vaultStorage;
    this.timerService = options.timerService;
    this.getSettings = options.getSettings;
    this.updateSettings = options.updateSettings;
    this.now = options.now ?? (() => new Date());
  }

  async initialize(): Promise<void> {
    await this.ensureDefaultTemplates();
  }

  getVaultFolderPaths(): string[] {
    return this.vaultStorage.getFolderPaths();
  }

  configurePolling(onPoll: () => void): number | null {
    this.stopPolling();

    const settings = this.getSettings();
    if (!settings.enabled) {
      return null;
    }

    const intervalMs = Math.max(1, settings.pollIntervalMinutes) * 60_000;
    this.pollingIntervalId = this.timerService.scheduleRepeating(
      onPoll,
      intervalMs,
    );
    return this.pollingIntervalId;
  }

  stopPolling(): void {
    if (this.pollingIntervalId == null) {
      return;
    }

    this.timerService.cancel(this.pollingIntervalId);
    this.pollingIntervalId = null;
  }

  async runOnce(): Promise<PullImportRunResult> {
    if (this.isRunning) {
      return {
        importedCount: 0,
        skippedCount: 0,
        nextUpdatedAt: this.getSettings().lastFetchedUpdatedAt,
        blockedAt: null,
        hasMore: false,
        initializedCursor: false,
      };
    }

    this.isRunning = true;
    try {
      await this.ensureDefaultTemplates();

      const settings = this.getSettings();
      const enabledRules = settings.rules.filter(
        (rule) => rule.enabled && rule.contentTypes.length > 0,
      );

      if (enabledRules.length === 0) {
        return {
          importedCount: 0,
          skippedCount: 0,
          nextUpdatedAt: settings.lastFetchedUpdatedAt,
          blockedAt: null,
          hasMore: false,
          initializedCursor: false,
        };
      }

      if (settings.lastFetchedUpdatedAt == null) {
        const initializedAt = this.now().toISOString();
        await this.updateSettings({
          ...settings,
          lastFetchedUpdatedAt: initializedAt,
        });
        return {
          importedCount: 0,
          skippedCount: 0,
          nextUpdatedAt: initializedAt,
          blockedAt: null,
          hasMore: false,
          initializedCursor: true,
        };
      }

      const response = await this.pollImportRpc({
        sinceUpdatedAt: settings.lastFetchedUpdatedAt,
        rules: enabledRules,
      });

      let importedCount = 0;
      let skippedCount = 0;

      for (const item of response.items) {
        const rule = enabledRules.find(
          (candidate) => candidate.id === item.rule_id,
        );
        if (rule == null) {
          continue;
        }

        const result = await this.writeImportFile({ item, rule });
        if (result === "imported") {
          importedCount += 1;
        } else {
          skippedCount += 1;
        }
      }

      const currentSettings = this.getSettings();
      const cursorChanged =
        currentSettings.lastFetchedUpdatedAt !== settings.lastFetchedUpdatedAt;
      if (!cursorChanged && response.next_updated_at != null) {
        await this.updateSettings({
          ...currentSettings,
          lastFetchedUpdatedAt: response.next_updated_at,
        });
      }

      return {
        importedCount,
        skippedCount,
        nextUpdatedAt: cursorChanged
          ? currentSettings.lastFetchedUpdatedAt
          : response.next_updated_at,
        blockedAt: response.blocked_at,
        hasMore: response.has_more,
        initializedCursor: false,
      };
    } finally {
      this.isRunning = false;
    }
  }

  async handleVaultRename(
    file: Pick<TAbstractFile, "path">,
    oldPath: string,
  ): Promise<boolean> {
    const settings = this.getSettings();
    const normalizedOldPath = normalizePath(oldPath);
    const normalizedNewPath = normalizePath(file.path);

    let changed = false;
    const nextRules = settings.rules.map((rule) => {
      const remappedTargetFolder = remapPath({
        currentPath: rule.targetFolderPath,
        oldPath: normalizedOldPath,
        newPath: normalizedNewPath,
      });

      if (remappedTargetFolder === rule.targetFolderPath) {
        return rule;
      }

      changed = true;
      return {
        ...rule,
        targetFolderPath: remappedTargetFolder,
      };
    });

    const nextPluginFolderPath = remapPath({
      currentPath: settings.pluginFolderPath,
      oldPath: normalizedOldPath,
      newPath: normalizedNewPath,
    });
    const nextTemplatesFolderPath = remapPath({
      currentPath: settings.templatesFolderPath,
      oldPath: normalizedOldPath,
      newPath: normalizedNewPath,
    });

    if (
      nextPluginFolderPath !== settings.pluginFolderPath ||
      nextTemplatesFolderPath !== settings.templatesFolderPath
    ) {
      changed = true;
    }

    if (!changed) {
      return false;
    }

    await this.updateSettings({
      ...settings,
      pluginFolderPath: nextPluginFolderPath,
      templatesFolderPath: nextTemplatesFolderPath,
      rules: nextRules,
    });
    return true;
  }

  async ensureDefaultTemplates(): Promise<void> {
    const settings = this.getSettings();
    await this.vaultStorage.ensureFolder(settings.pluginFolderPath);
    await this.vaultStorage.ensureFolder(settings.templatesFolderPath);

    for (const definition of OBSIDIAN_IMPORT_CONTENT_TYPE_DEFINITIONS) {
      const templatePath = getTemplatePath(settings, definition.type);
      const existingTemplate = this.vaultStorage.getFile(templatePath);
      if (existingTemplate != null) {
        if (this.vaultStorage.isMarkdownFile(existingTemplate)) {
          await this.upgradeGeneratedDefaultTemplate({
            templateFile: existingTemplate,
            contentType: definition.type,
          });
        }
        continue;
      }

      await this.vaultStorage.createFile(
        templatePath,
        buildDefaultTemplate(definition.type),
      );
    }
  }

  private async upgradeGeneratedDefaultTemplate(params: {
    templateFile: TFile;
    contentType: ObsidianImportContentType;
  }): Promise<void> {
    const currentTemplate = await this.vaultStorage.readFile(
      params.templateFile,
    );
    const generatedTemplatesToUpgrade = getGeneratedDefaultTemplatesToUpgrade(
      params.contentType,
    );

    if (!generatedTemplatesToUpgrade.includes(currentTemplate.trim())) {
      return;
    }

    await this.vaultStorage.processFile(params.templateFile, (contents) =>
      contents === currentTemplate
        ? buildDefaultTemplate(params.contentType)
        : contents,
    );
  }

  private async pollImportRpc(params: {
    sinceUpdatedAt: string;
    rules: PullImportRuleSettings[];
  }): Promise<ObsidianPullImportRpcResponse> {
    const rpcRules = params.rules.map(
      (rule, index): ObsidianPullImportStorageRule => ({
        ruleId: rule.id,
        ruleOrder: index,
        contentTypes: rule.contentTypes,
      }),
    );

    let data: unknown;
    try {
      data = await this.storage.pollImports({
        sinceUpdatedAt: params.sinceUpdatedAt,
        rules: rpcRules,
        limit: DEFAULT_POLL_LIMIT,
      });
    } catch (error) {
      if (isPullImportAuthRequiredRpcError(error)) {
        throw new ObsidianPullImportAuthRequiredError(error);
      }
      throw error;
    }

    return parseRpcResponse(data);
  }

  private async writeImportFile(params: {
    item: ObsidianPullImportRpcItem;
    rule: PullImportRuleSettings;
  }): Promise<"imported" | "skipped"> {
    const rendered = await this.renderImportTemplate(params.item);

    if (params.item.content_type === "annotation") {
      const parentFile = await this.findAnnotationParentFile(params.item);
      if (parentFile != null) {
        return this.appendAnnotationToParentFile({
          item: params.item,
          parentFile,
          rendered,
        });
      }
    }

    await this.vaultStorage.ensureFolder(params.rule.targetFolderPath);
    const filePath = getImportFilePath(params);

    if (this.vaultStorage.getFile(filePath) != null) {
      return "skipped";
    }

    await this.vaultStorage.createFile(filePath, rendered);
    return "imported";
  }

  private async renderImportTemplate(
    item: ObsidianPullImportRpcItem,
  ): Promise<string> {
    const templatePath = getTemplatePath(this.getSettings(), item.content_type);
    if (this.vaultStorage.getFile(templatePath) == null) {
      await this.vaultStorage.createFile(
        templatePath,
        buildDefaultTemplate(item.content_type),
      );
    }

    const abstractTemplateFile = this.vaultStorage.getFile(templatePath);
    const templateFile =
      abstractTemplateFile != null &&
      this.vaultStorage.isMarkdownFile(abstractTemplateFile)
        ? abstractTemplateFile
        : null;
    const template =
      templateFile != null
        ? await this.vaultStorage.readFile(templateFile)
        : buildDefaultTemplate(item.content_type);
    const metadata = await this.getTemplateMetadata(item);
    const rendered = renderMarkdownTemplate(template, metadata);

    return ensureHiddenContentIdMarker(rendered, item.content_id);
  }

  private async getTemplateMetadata(
    item: ObsidianPullImportRpcItem,
  ): Promise<UnknownRecord> {
    const baseMetadata = getTemplateMetadata(item);
    const tagNames = await this.loadTemplateTagNames(baseMetadata);
    const annotationParentUrl =
      item.content_type === "annotation"
        ? getAnnotationParentUrl(baseMetadata)
        : null;
    const mediaTranscript = getMediaTranscript(item.content_type, baseMetadata);
    const summary = getContentSummary(baseMetadata);
    const metadata = {
      ...baseMetadata,
      ...(annotationParentUrl ? { parent_url: annotationParentUrl } : {}),
      share_url: getMemexUrl(
        buildSharedReadPath({ contentId: item.content_id }),
      ),
      ...(mediaTranscript ? { transcript: mediaTranscript } : {}),
      ...(summary ? { summary } : {}),
      published: formatTimestampText(baseMetadata.published_at),
      tags: tagNames,
      tag_names: tagNames,
    };

    return metadata;
  }

  private async loadTemplateTagNames(
    metadata: UnknownRecord,
  ): Promise<string[]> {
    const existingTagNames = normalizeStringArray(metadata.tags);
    if (existingTagNames.length > 0) {
      return existingTagNames;
    }

    const tagIds = normalizeStringArray(metadata.tag_ids);
    if (tagIds.length === 0) {
      return [];
    }

    return this.storage.loadTagNames(tagIds);
  }

  private async findAnnotationParentFile(
    item: ObsidianPullImportRpcItem,
  ): Promise<TFile | null> {
    const parentContentId = getAnnotationParentContentId(item);
    if (parentContentId == null) {
      return null;
    }

    return this.vaultStorage.findMarkdownFile({
      matches: (markdown) => containsContentIdMarker(markdown, parentContentId),
    });
  }

  private async appendAnnotationToParentFile(params: {
    item: ObsidianPullImportRpcItem;
    parentFile: TFile;
    rendered: string;
  }): Promise<"imported" | "skipped"> {
    const annotationMarker = getHiddenAnnotationIdMarker(
      params.item.content_id,
      params.item.rule_id,
    );
    let appended = false;
    let skipped = false;

    await this.vaultStorage.processFile(params.parentFile, (data) => {
      if (data.includes(annotationMarker)) {
        skipped = true;
        return data;
      }

      appended = true;
      return appendAnnotationMarkdown({
        document: data,
        annotationMarkdown: buildAnnotationAppendMarkdown({
          marker: annotationMarker,
          item: params.item,
          rendered: params.rendered,
        }),
      });
    });

    return appended && !skipped ? "imported" : "skipped";
  }
}

function getTemplatePath(
  settings: PullImportSettings,
  contentType: ObsidianImportContentType,
): string {
  return normalizePath(`${settings.templatesFolderPath}/${contentType}.md`);
}

function remapPath(params: {
  currentPath: string;
  oldPath: string;
  newPath: string;
}): string {
  const currentPath = normalizePath(params.currentPath);
  const oldPath = normalizePath(params.oldPath);
  const newPath = normalizePath(params.newPath);

  if (currentPath === oldPath) {
    return newPath;
  }

  if (currentPath.startsWith(`${oldPath}/`)) {
    return normalizePath(`${newPath}/${currentPath.slice(oldPath.length + 1)}`);
  }

  return currentPath;
}
