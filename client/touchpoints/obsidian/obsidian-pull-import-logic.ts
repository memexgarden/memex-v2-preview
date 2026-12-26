import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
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
  remapPath,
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

  initializeEffect(): Effect.Effect<void, unknown> {
    return this.ensureDefaultTemplatesEffect();
  }

  initialize(): Promise<void> {
    return runBoundaryEffect(this.initializeEffect());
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

  runOnceEffect(): Effect.Effect<PullImportRunResult, unknown> {
    return Effect.suspend(() => {
      if (this.isRunning) {
        return Effect.succeed({
          importedCount: 0,
          skippedCount: 0,
          nextUpdatedAt: this.getSettings().lastFetchedUpdatedAt,
          blockedAt: null,
          hasMore: false,
          initializedCursor: false,
        });
      }

      this.isRunning = true;
      return Effect.gen({ self: this }, function* () {
        yield* this.ensureDefaultTemplatesEffect();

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
          yield* this.updateSettingsEffect({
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

        const response = yield* this.pollImportRpcEffect({
          sinceUpdatedAt: settings.lastFetchedUpdatedAt,
          rules: enabledRules,
        });

        const batch = yield* this.writeImportBatchEffect({
          response,
          rules: enabledRules,
          cursor: settings.lastFetchedUpdatedAt,
        });

        return {
          ...batch,
          blockedAt: response.blocked_at,
          hasMore: response.has_more,
          initializedCursor: false,
        };
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            this.isRunning = false;
          }),
        ),
      );
    });
  }

  runOnce(): Promise<PullImportRunResult> {
    return runBoundaryEffect(this.runOnceEffect());
  }

  handleVaultRenameEffect(
    file: Pick<TAbstractFile, "path">,
    oldPath: string,
  ): Effect.Effect<boolean, unknown> {
    return Effect.gen({ self: this }, function* () {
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

      yield* this.updateSettingsEffect({
        ...settings,
        pluginFolderPath: nextPluginFolderPath,
        templatesFolderPath: nextTemplatesFolderPath,
        rules: nextRules,
      });
      return true;
    });
  }

  handleVaultRename(
    file: Pick<TAbstractFile, "path">,
    oldPath: string,
  ): Promise<boolean> {
    return runBoundaryEffect(this.handleVaultRenameEffect(file, oldPath));
  }

  ensureDefaultTemplatesEffect(): Effect.Effect<void, unknown> {
    // Rule W: accepted vault folder and template writes complete cleanly.
    return Effect.uninterruptible(
      Effect.gen({ self: this }, function* () {
        const settings = this.getSettings();
        yield* tryPromise(() =>
          this.vaultStorage.ensureFolder(settings.pluginFolderPath),
        );
        yield* tryPromise(() =>
          this.vaultStorage.ensureFolder(settings.templatesFolderPath),
        );

        for (const definition of OBSIDIAN_IMPORT_CONTENT_TYPE_DEFINITIONS) {
          const templatePath = getTemplatePath(settings, definition.type);
          const existingTemplate = this.vaultStorage.getFile(templatePath);
          if (existingTemplate != null) {
            if (this.vaultStorage.isMarkdownFile(existingTemplate)) {
              yield* this.upgradeGeneratedDefaultTemplateEffect({
                templateFile: existingTemplate,
                contentType: definition.type,
              });
            }
            continue;
          }

          yield* tryPromise(() =>
            this.vaultStorage.createFile(
              templatePath,
              buildDefaultTemplate(definition.type),
            ),
          );
        }
      }),
    );
  }

  ensureDefaultTemplates(): Promise<void> {
    return runBoundaryEffect(this.ensureDefaultTemplatesEffect());
  }

  private updateSettingsEffect(
    settings: PullImportSettings,
  ): Effect.Effect<void, unknown> {
    // Rule W: accepted cursor and path updates finish after pane close.
    return Effect.uninterruptible(
      tryPromise(() => this.updateSettings(settings)),
    );
  }

  private upgradeGeneratedDefaultTemplateEffect(params: {
    templateFile: TFile;
    contentType: ObsidianImportContentType;
  }): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const currentTemplate = yield* tryPromise(() =>
        this.vaultStorage.readFile(params.templateFile),
      );
      const generatedTemplatesToUpgrade = getGeneratedDefaultTemplatesToUpgrade(
        params.contentType,
      );

      if (!generatedTemplatesToUpgrade.includes(currentTemplate.trim())) {
        return;
      }

      yield* tryPromise(() =>
        this.vaultStorage.processFile(params.templateFile, (contents) =>
          contents === currentTemplate
            ? buildDefaultTemplate(params.contentType)
            : contents,
        ),
      );
    });
  }

  private pollImportRpcEffect(params: {
    sinceUpdatedAt: string;
    rules: PullImportRuleSettings[];
  }): Effect.Effect<ObsidianPullImportRpcResponse, unknown> {
    return Effect.gen({ self: this }, function* () {
      const rpcRules = params.rules.map(
        (rule, index): ObsidianPullImportStorageRule => ({
          ruleId: rule.id,
          ruleOrder: index,
          contentTypes: rule.contentTypes,
        }),
      );

      const data = yield* tryPromise(() =>
        this.storage.pollImports({
          sinceUpdatedAt: params.sinceUpdatedAt,
          rules: rpcRules,
          limit: DEFAULT_POLL_LIMIT,
        }),
      ).pipe(
        Effect.mapError((error) =>
          isPullImportAuthRequiredRpcError(error)
            ? new ObsidianPullImportAuthRequiredError(error)
            : error,
        ),
      );

      return parseRpcResponse(data);
    });
  }

  /**
   * Writes the notes of one poll and saves its cursor. An interruption stops
   * the batch only before its first note. After that, a missing cursor would
   * import the same notes again and copy each one that the person moved.
   */
  private writeImportBatchEffect(params: {
    response: ObsidianPullImportRpcResponse;
    rules: PullImportRuleSettings[];
    cursor: string;
  }): Effect.Effect<
    Pick<
      PullImportRunResult,
      "importedCount" | "skippedCount" | "nextUpdatedAt"
    >,
    unknown
  > {
    const { response, rules, cursor } = params;
    return Effect.uninterruptibleMask((restore) =>
      Effect.gen({ self: this }, function* () {
        let importedCount = 0;
        let skippedCount = 0;

        for (const item of response.items) {
          const rule = rules.find((candidate) => candidate.id === item.rule_id);
          if (rule == null) {
            continue;
          }

          const prepare = this.prepareImportEffect(item);
          const prepared = yield* importedCount === 0
            ? restore(prepare)
            : prepare;
          const result = yield* this.writeImportFileEffect({
            item,
            rule,
            ...prepared,
          });
          if (result === "imported") {
            importedCount += 1;
          } else {
            skippedCount += 1;
          }
        }

        const currentSettings = this.getSettings();
        const cursorChanged = currentSettings.lastFetchedUpdatedAt !== cursor;
        if (!cursorChanged && response.next_updated_at != null) {
          yield* this.updateSettingsEffect({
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
        };
      }),
    );
  }

  /** Reads what a note needs, before the note is written. */
  private prepareImportEffect(
    item: ObsidianPullImportRpcItem,
  ): Effect.Effect<{ rendered: string; parentFile: TFile | null }, unknown> {
    return Effect.gen({ self: this }, function* () {
      const rendered = yield* this.renderImportTemplateEffect(item);
      const parentFile =
        item.content_type === "annotation"
          ? yield* this.findAnnotationParentFileEffect(item)
          : null;
      return { rendered, parentFile };
    });
  }

  private writeImportFileEffect(params: {
    item: ObsidianPullImportRpcItem;
    rule: PullImportRuleSettings;
    rendered: string;
    parentFile: TFile | null;
  }): Effect.Effect<"imported" | "skipped", unknown> {
    return Effect.gen({ self: this }, function* () {
      const { item, parentFile, rendered } = params;
      if (parentFile != null) {
        return yield* this.appendAnnotationToParentFileEffect({
          item,
          parentFile,
          rendered,
        });
      }

      yield* tryPromise(() =>
        this.vaultStorage.ensureFolder(params.rule.targetFolderPath),
      );
      const filePath = getImportFilePath(params);

      if (this.vaultStorage.getFile(filePath) != null) {
        return "skipped";
      }

      yield* tryPromise(() => this.vaultStorage.createFile(filePath, rendered));
      return "imported";
    });
  }

  private renderImportTemplateEffect(
    item: ObsidianPullImportRpcItem,
  ): Effect.Effect<string, unknown> {
    return Effect.gen({ self: this }, function* () {
      const templatePath = getTemplatePath(
        this.getSettings(),
        item.content_type,
      );
      if (this.vaultStorage.getFile(templatePath) == null) {
        yield* tryPromise(() =>
          this.vaultStorage.createFile(
            templatePath,
            buildDefaultTemplate(item.content_type),
          ),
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
          ? yield* tryPromise(() => this.vaultStorage.readFile(templateFile))
          : buildDefaultTemplate(item.content_type);
      const metadata = yield* this.getTemplateMetadataEffect(item);
      const rendered = renderMarkdownTemplate(template, metadata);

      return ensureHiddenContentIdMarker(rendered, item.content_id);
    });
  }

  private getTemplateMetadataEffect(
    item: ObsidianPullImportRpcItem,
  ): Effect.Effect<UnknownRecord, unknown> {
    return Effect.gen({ self: this }, function* () {
      const baseMetadata = getTemplateMetadata(item);
      const tagNames = yield* this.loadTemplateTagNamesEffect(baseMetadata);
      const annotationParentUrl =
        item.content_type === "annotation"
          ? getAnnotationParentUrl(baseMetadata)
          : null;
      const mediaTranscript = getMediaTranscript(
        item.content_type,
        baseMetadata,
      );
      const summary = getContentSummary(baseMetadata);
      return {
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
    });
  }

  private loadTemplateTagNamesEffect(
    metadata: UnknownRecord,
  ): Effect.Effect<string[], unknown> {
    return Effect.suspend(() => {
      const existingTagNames = normalizeStringArray(metadata.tags);
      if (existingTagNames.length > 0) {
        return Effect.succeed(existingTagNames);
      }

      const tagIds = normalizeStringArray(metadata.tag_ids);
      if (tagIds.length === 0) {
        return Effect.succeed([]);
      }

      return tryPromise(() => this.storage.loadTagNames(tagIds));
    });
  }

  private findAnnotationParentFileEffect(
    item: ObsidianPullImportRpcItem,
  ): Effect.Effect<TFile | null, unknown> {
    return Effect.suspend(() => {
      const parentContentId = getAnnotationParentContentId(item);
      if (parentContentId == null) {
        return Effect.succeed(null);
      }

      return tryPromise(() =>
        this.vaultStorage.findMarkdownFile({
          matches: (markdown) =>
            containsContentIdMarker(markdown, parentContentId),
        }),
      );
    });
  }

  private appendAnnotationToParentFileEffect(params: {
    item: ObsidianPullImportRpcItem;
    parentFile: TFile;
    rendered: string;
  }): Effect.Effect<"imported" | "skipped", unknown> {
    return Effect.gen({ self: this }, function* () {
      const annotationMarker = getHiddenAnnotationIdMarker(
        params.item.content_id,
        params.item.rule_id,
      );
      let appended = false;
      let skipped = false;

      yield* tryPromise(() =>
        this.vaultStorage.processFile(params.parentFile, (data) => {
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
        }),
      );

      return appended && !skipped ? "imported" : "skipped";
    });
  }
}

function tryPromise<A>(work: () => Promise<A>): Effect.Effect<A, unknown> {
  return Effect.tryPromise({
    try: work,
    catch: (error) => error,
  });
}

function getTemplatePath(
  settings: PullImportSettings,
  contentType: ObsidianImportContentType,
): string {
  return normalizePath(`${settings.templatesFolderPath}/${contentType}.md`);
}
