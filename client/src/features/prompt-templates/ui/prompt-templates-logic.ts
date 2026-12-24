import { Effect } from "effect";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import { DEFAULT_PROMPTS } from "../utils/default-prompts";
import type {
  AIThinkingLevel,
  PromptTemplate,
  PromptTemplateCollectionId,
} from "@app/common/features/prompt-templates/storage/types";
import type { AIChatSelectedModel } from "@app/common/features/ai-chat/types";
import type { MemexEditorRef } from "@/features/editor/types";
import {
  assignStoredTemplateIds,
  buildDefaultTemplates,
  buildNewTemplate,
  getNeighborIndex,
  moveTemplateToIndex,
  sortTemplates,
} from "../utils/prompt-template-list-changes";
import {
  filterTemplates,
  findEditingTemplate,
  getDefaultThinkingLevel,
  getModelSelectionValue,
  groupTemplates,
  orderTemplates,
  type PromptTemplateGroup,
} from "../utils/prompt-template-list-view";
import {
  followTemplateDrag,
  getTemplateRowOffset,
  listenForPointerDownOutside,
  measureTemplateDrag,
  type PromptTemplateDragStart,
  type PromptTemplateDrop,
} from "./prompt-template-pointer-operations";
import {
  reportTemplateError,
  showMirrorRefreshError,
} from "./prompt-template-error-reports";
import { deleteStoredTemplate } from "./prompt-template-delete-operations";
import { readTemplatesEffect } from "./prompt-template-read-operations";
import {
  buildNewTemplateDraft,
  CLOSED_EDITOR,
  buildTemplateDraft,
  getDraftModel,
  getDraftThinkingLevel,
  getDraftTemplateFields,
  getInitialPromptTemplatesState,
  isTemplateListWritable,
  NO_TEMPLATE_DRAG,
} from "./prompt-templates-state";

import type {
  PromptTemplateDraft,
  PromptTemplatesLogicDeps,
  PromptTemplatesLogicProps,
  PromptTemplatesState,
  SettingsPluginState,
} from "./prompt-templates-logic-types";

type ElementRef<Target> = { current: Target | null };

export class PromptTemplatesLogic extends Logic<
  PromptTemplatesLogicDeps,
  PromptTemplatesState
> {
  readonly listRef: ElementRef<HTMLDivElement> = { current: null };
  readonly templateEditorRef: ElementRef<MemexEditorRef> = { current: null };
  readonly pickerFooterSearchRef: ElementRef<HTMLDivElement> = {
    current: null,
  };
  readonly pickerFooterSearchInputRef: ElementRef<HTMLInputElement> = {
    current: null,
  };
  private templateWriteVersion = 0;
  private isDraggingTemplates = false;
  private stopTemplateDragListeners: (() => void) | null = null;
  private stopFooterSearchListener: (() => void) | null = null;

  constructor(deps: PromptTemplatesLogicDeps) {
    super({
      deps,
      initialState: getInitialPromptTemplatesState(deps.initialInputs),
    });
  }

  protected async onInitialize() {
    const signal = this.signal;
    await this.loadTemplates();
    if (!signal.aborted) this.updateFooterSearchOutsideListener();
  }

  protected onInputsChange(previous: PromptTemplatesLogicProps): void {
    if (previous.showPickerFooter !== this.currentInputs.showPickerFooter) {
      this.updateFooterSearchOutsideListener();
    }
    if (
      previous.onDefaultTemplateChange !==
        this.currentInputs.onDefaultTemplateChange &&
      this.state.templatesLoadState === "success"
    ) {
      this.currentInputs.onDefaultTemplateChange?.(
        this.getDefaultTemplate(this.state),
      );
    }
  }

  protected async onCleanup(): Promise<void> {
    this.stopTemplateDragListeners?.();
    this.stopFooterSearchListener?.();
  }

  async createTemplate(
    partial: Partial<PromptTemplate> = {},
  ): Promise<PromptTemplate> {
    const current = sortTemplates(this.state.templates);
    const newTemplate = buildNewTemplate({
      id: generateUUID(),
      collectionId: this.collectionId,
      sortedTemplates: current,
      partial,
    });
    if (!(await this.updateTemplateList([...current, newTemplate]))) {
      throw new Error("Could not create prompt template");
    }
    return newTemplate;
  }

  async updateTemplate(updated: PromptTemplate): Promise<boolean> {
    const current = sortTemplates(this.state.templates);
    if (!current.some((template) => template.id === updated.id)) return false;
    return this.updateTemplateList(
      current.map((template) =>
        template.id === updated.id ? updated : template,
      ),
    );
  }

  async deleteTemplate(templateId: string): Promise<void> {
    if (!this.canWriteTemplates()) return;
    const signal = this.signal;
    const collectionId = this.collectionId;
    const previousTemplates = sortTemplates(this.state.templates);
    const target = previousTemplates.find(({ id }) => id === templateId);
    if (!target) return;
    const nextTemplates = previousTemplates.filter(
      ({ id }) => id !== templateId,
    );

    await this.executeTask("deleteTemplate", () => {
      let restoreTemplates = previousTemplates;
      let mirrorSyncFailed = false;
      return Effect.suspend(() => {
        this.templateWriteVersion += 1;
        this.setTemplates(nextTemplates);
        return deleteStoredTemplate(this.deps.bgModules, {
          target,
          nextTemplates,
          collectionId,
          onListStored: (templates) => {
            if (!signal.aborted) this.setTemplates(templates);
          },
          onTargetStored: (storedTarget) => {
            restoreTemplates = [storedTarget];
          },
          onMirrorSync: (failed) => {
            mirrorSyncFailed = failed;
          },
        });
      }).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            if (!signal.aborted && this.state.editingId === templateId) {
              this.closeEditor();
            }
          }),
        ),
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (!signal.aborted) {
              this.setTemplates(restoreTemplates);
              if (
                restoreTemplates !== previousTemplates &&
                this.state.editingId === templateId
              ) {
                this.setState({ editingId: restoreTemplates[0].id });
              }
            }
            reportTemplateError(this.deps.bgModules, {
              operation: "delete-template",
              title: "Could not delete prompt template",
              error,
              signal,
            });
          }),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            if (!signal.aborted && mirrorSyncFailed) showMirrorRefreshError();
          }),
        ),
        Effect.uninterruptible,
      );
    });
  }

  async deleteEditingTemplate(): Promise<void> {
    const { editingId } = this.state;
    if (!editingId || !this.isEditingExistingTemplate(this.state)) {
      return;
    }
    await this.deleteTemplate(editingId);
  }

  isEditingExistingTemplate(state = this.state): boolean {
    return (
      state.editingId != null &&
      state.templates.some((template) => template.id === state.editingId)
    );
  }

  async reorderTemplate(
    templateId: string,
    toIndex: number,
    attemptedRespace = false,
  ): Promise<void> {
    const templates = sortTemplates(this.state.templates);
    if (!templates.some((template) => template.id === templateId)) {
      return;
    }
    await this.updateTemplateList(
      moveTemplateToIndex({
        sortedTemplates: templates,
        templateId,
        toIndex,
        canRespace: !attemptedRespace,
      }),
    );
  }

  private get collectionId(): PromptTemplateCollectionId {
    return this.currentInputs.promptTemplateCollectionId ?? "aiChat";
  }

  private async loadTemplates() {
    const signal = this.signal;
    await this.executeTask("templatesLoad", () =>
      readTemplatesEffect(this.deps, {
        collectionId: this.collectionId,
        getAccountId: () => this.accountId,
      }).pipe(
        Effect.flatMap((stored) =>
          Effect.try({
            try: () => this.showLoadedTemplates(stored),
            catch: (error) => error,
          }),
        ),
        Effect.tapError((error) =>
          Effect.sync(() =>
            reportTemplateError(this.deps.bgModules, {
              operation: "load-templates",
              error,
              signal,
            }),
          ),
        ),
      ),
    );
  }

  private get accountId(): string | undefined {
    return this.deps.globalLogic.state.user?.id;
  }

  private showLoadedTemplates(stored: PromptTemplate[] | null): void {
    this.setTemplates(
      stored === null
        ? buildDefaultTemplates(
            this.currentInputs.promptTemplateDefaults ?? DEFAULT_PROMPTS,
            this.collectionId,
          )
        : sortTemplates(stored),
      "success",
    );
    if (stored != null && stored.length > 0) {
      void this.syncTemplatesFromStorage();
    }
  }

  private async syncTemplatesFromStorage() {
    if (!this.canWriteTemplates()) return;
    const signal = this.signal;
    const writeVersion = this.templateWriteVersion;
    const { accountId } = this;
    await this.executeTask("templatesSync", () =>
      Effect.tryPromise({
        try: () =>
          this.deps.bgModules.promptTemplates.syncPromptTemplates({
            collectionId: this.collectionId,
          }),
        catch: (error) => error,
      }).pipe(
        Effect.flatMap((synced) =>
          Effect.try({
            try: () => {
              if (
                writeVersion !== this.templateWriteVersion ||
                this.accountId !== accountId
              ) {
                return;
              }
              this.setTemplates(sortTemplates(synced), "success");
            },
            catch: (error) => error,
          }),
        ),
        Effect.tapError((error) =>
          Effect.sync(() =>
            reportTemplateError(this.deps.bgModules, {
              operation: "sync-templates",
              title: "Could not refresh prompt templates",
              error,
              signal,
            }),
          ),
        ),
      ),
    );
  }

  private canWriteTemplates(): boolean {
    return !this.signal.aborted && isTemplateListWritable(this.state);
  }

  private async updateTemplateList(
    templates: PromptTemplate[],
  ): Promise<boolean> {
    if (!this.canWriteTemplates()) return false;
    const signal = this.signal;
    const previousTemplates = this.state.templates;
    const templatesToSave = assignStoredTemplateIds(sortTemplates(templates));
    let saved = false;
    await this.executeTask("saveTemplates", () =>
      Effect.tryPromise({
        try: () => {
          this.templateWriteVersion += 1;
          this.setTemplates(templatesToSave);
          return this.deps.bgModules.promptTemplates.savePromptTemplate(
            templatesToSave,
            { collectionId: this.collectionId },
          );
        },
        catch: (error) => error,
      }).pipe(
        Effect.map((result) => {
          saved = true;
          if (!signal.aborted && result === "sync-failed") {
            showMirrorRefreshError();
          }
        }),
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (!signal.aborted) this.setTemplates(previousTemplates);
            reportTemplateError(this.deps.bgModules, {
              operation: "save-templates",
              title: "Could not save prompt templates",
              error,
              signal,
            });
          }),
        ),
        Effect.uninterruptible,
      ),
    );
    return saved;
  }

  private setTemplates(
    templates: PromptTemplate[],
    templatesLoadState?: TaskState,
  ) {
    if (this.signal.aborted) return;
    this.setState({
      templates,
      ...(templatesLoadState ? { templatesLoadState } : {}),
      ...(!this.isDraggingTemplates
        ? {
            orderedTemplateIds: templates.map((template) => template.id),
          }
        : {}),
    });
    if (templatesLoadState === "success") {
      this.currentInputs.onDefaultTemplateChange?.(templates[0] ?? null);
    }
  }

  openEditor(template: PromptTemplate, target: HTMLElement | null) {
    this.setState({
      editingId: template.id,
      editingAnchor: target,
      draft: buildTemplateDraft(template),
    });
  }

  closeEditor() {
    this.setState(CLOSED_EDITOR);
  }

  updateDraft(updates: Partial<PromptTemplateDraft>) {
    if (!this.state.draft) {
      return;
    }
    this.setState({ draft: { ...this.state.draft, ...updates } });
  }

  async saveEditingTemplate() {
    const { editingId, draft } = this.state;
    if (!editingId || !draft || !this.canWriteTemplates()) return;

    await this.executeTask("saveEditing", () =>
      Effect.tryPromise({
        try: () => this.saveDraft(editingId, draft),
        catch: (error) => error,
      }).pipe(
        Effect.map(() => {
          if (this.state.editingId === editingId) this.closeEditor();
        }),
      ),
    );
  }

  private async saveDraft(
    editingId: string,
    draft: PromptTemplateDraft,
  ): Promise<void> {
    const template = this.state.templates.find((t) => t.id === editingId);
    const changes = getDraftTemplateFields(draft);
    if (!template) {
      await this.createTemplate({
        ...changes,
        thinkingLevel: draft.thinkingLevel,
      });
      return;
    }
    const saved = await this.updateTemplate({
      ...template,
      ...changes,
      thinkingLevel: draft.thinkingLevel ?? undefined,
    });
    if (!saved) throw new Error("Could not save prompt template");
  }

  async toggleTemplateFavorite(templateId: string): Promise<void> {
    const template = this.state.templates.find((t) => t.id === templateId);
    if (!template) {
      return;
    }

    await this.updateTemplate({
      ...template,
      isFavorite: template.isFavorite !== true,
    });
  }

  async addTemplateAndOpenEditor(
    defaultAnchor: HTMLElement | null,
  ): Promise<void> {
    if (!this.canWriteTemplates()) return;
    this.setState({
      editingId: generateUUID(),
      editingAnchor: defaultAnchor,
      draft: buildNewTemplateDraft(),
    });
  }

  moveTemplate(templateId: string, direction: "up" | "down"): Promise<void> {
    const targetIndex = getNeighborIndex({
      sortedTemplates: sortTemplates(this.state.templates),
      templateId,
      direction,
    });
    return targetIndex === null
      ? Promise.resolve()
      : this.reorderTemplate(templateId, targetIndex);
  }

  getEditingTemplate(state = this.state): PromptTemplate | null {
    return findEditingTemplate(state);
  }

  openEmojiPicker() {
    this.setState({ isEmojiPickerOpen: true });
  }

  closeEmojiPicker() {
    this.setState({ isEmojiPickerOpen: false });
  }

  getOrderedTemplates(state: Readonly<PromptTemplatesState>): PromptTemplate[] {
    return orderTemplates(state);
  }

  getFilteredTemplates(
    state: Readonly<PromptTemplatesState>,
  ): PromptTemplate[] {
    return filterTemplates(orderTemplates(state), state.templateSearchQuery);
  }

  getGroupedTemplates(
    pickerMode: boolean,
    filteredTemplates = this.getFilteredTemplates(this.state),
  ): PromptTemplateGroup[] {
    return pickerMode
      ? groupTemplates(filteredTemplates)
      : [{ title: "", templates: filteredTemplates }];
  }

  getDefaultTemplate(
    state: Readonly<PromptTemplatesState>,
  ): PromptTemplate | null {
    return this.getOrderedTemplates(state)[0] ?? null;
  }

  getEditorId(state: Readonly<PromptTemplatesState>): string {
    const template = findEditingTemplate(state);
    return `prompt-template-${template?.id ?? "editor"}`;
  }

  getPromptTemplateDefaultThinkingLevel(
    settingsState: Readonly<SettingsPluginState>,
  ): AIThinkingLevel {
    return getDefaultThinkingLevel(settingsState);
  }

  /**
   * The draft model as a picker value. Templates saved before the model
   * picker listed provider models keep a bare OpenRouter model ID.
   */
  getDraftModelSelectionValue(state: Readonly<PromptTemplatesState>): string {
    return getModelSelectionValue(state.draft?.model?.id);
  }

  setAddButtonElement = (addButtonElement: HTMLDivElement | null) =>
    this.setState({ addButtonElement });

  setEmojiButtonElement = (emojiButtonElement: HTMLButtonElement | null) =>
    this.setState({ emojiButtonElement });

  setTemplateSearchQuery = (templateSearchQuery: string) => {
    this.setState({ templateSearchQuery });
    this.updateFooterSearchOutsideListener();
  };

  setTemplateSearchVisible = (isTemplateSearchVisible: boolean) => {
    this.setState({ isTemplateSearchVisible });
    if (isTemplateSearchVisible && this.currentInputs.showPickerFooter) {
      requestAnimationFrame(() =>
        this.pickerFooterSearchInputRef.current?.focus(),
      );
    }
    this.updateFooterSearchOutsideListener();
  };

  toggleTemplateSearchVisible = () => {
    this.setTemplateSearchVisible(!this.state.isTemplateSearchVisible);
  };

  setSearchOpen = (isSearchOpen: boolean) => this.setState({ isSearchOpen });
  setTagPickerOpen = (isTagPickerOpen: boolean) =>
    this.setState({ isTagPickerOpen });

  addMention = (contentId: string, tagId?: string) =>
    this.templateEditorRef.current?.addMention({ contentId, tagId });

  getTemplateRowOffset = (
    templateId: string,
    state: Readonly<PromptTemplatesState>,
  ): number => {
    return getTemplateRowOffset(templateId, state);
  };

  handleTemplateDragStart = (params: PromptTemplateDragStart) => {
    const { templateId, event, visibleTemplates } = params;
    const listElement = this.listRef.current;
    if (
      !listElement ||
      !this.canWriteTemplates() ||
      visibleTemplates.length < 2
    )
      return;
    const drag = measureTemplateDrag({
      listElement,
      templateId,
      visibleTemplates,
      startY: event.clientY,
    });
    if (!drag) return;
    this.stopTemplateDragListeners?.();
    this.isDraggingTemplates = true;
    this.setState({
      draggingTemplateId: templateId,
      dragTargetIndex: drag.session.originalIndex,
      dragActiveOffset: 0,
      dragLayout: drag.layout,
    });
    event.preventDefault();
    event.stopPropagation();
    this.stopTemplateDragListeners = followTemplateDrag({
      session: drag.session,
      getTargetIndex: () => this.state.dragTargetIndex,
      applyPatch: (patch) => this.setState(patch),
      onEnd: (drop) => this.finishTemplateDrag(drop),
    });
  };

  private finishTemplateDrag(drop: PromptTemplateDrop | null) {
    this.stopTemplateDragListeners = null;
    this.isDraggingTemplates = false;
    this.setState(NO_TEMPLATE_DRAG);
    if (!drop) return;
    const fullIndex = sortTemplates(this.state.templates).findIndex(
      (template) => template.id === drop.targetId,
    );
    if (fullIndex === -1) return;
    const signal = this.signal;
    void this.reorderTemplate(drop.templateId, fullIndex).catch((error) => {
      reportTemplateError(this.deps.bgModules, {
        operation: "reorder-templates",
        title: "Could not reorder prompt templates",
        error,
        signal,
      });
    });
  }

  updateDraftModel = (value: string, model: AIChatSelectedModel | undefined) =>
    this.updateDraft({ model: getDraftModel(value, model) });

  updateDraftThinkingLevel = (value: AIThinkingLevel) =>
    this.updateDraft({
      thinkingLevel: getDraftThinkingLevel(
        value,
        this.deps.globalLogic.plugins.settings.state,
      ),
    });

  private updateFooterSearchOutsideListener() {
    this.stopFooterSearchListener?.();
    this.stopFooterSearchListener = null;
    if (
      !this.currentInputs.showPickerFooter ||
      !this.state.isTemplateSearchVisible ||
      this.state.templateSearchQuery.trim()
    )
      return;
    this.stopFooterSearchListener = listenForPointerDownOutside(
      () => this.pickerFooterSearchRef.current,
      () => this.setTemplateSearchVisible(false),
    );
  }
}
