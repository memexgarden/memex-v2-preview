import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { ConfirmationDialogPlugin } from "@/features/core/ui/components/confirmation-dialog/confirmation-dialog-plugin";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import type {
  AutoTaggingRuleEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import { parseProviderRuntimeModelSelectionValue } from "@app/common/features/ai-runtime/types";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { trackAccount } from "@/features/core/utils/track-account";
import { getAutoTaggingRules } from "../utils/get-auto-tagging-rules";
import {
  type RuleConditionKind,
  type RuleExpression,
} from "@/features/core/ui/components/rules-designer/expression";
import {
  countFullLibraryScanItems,
  enqueueFullLibraryBackfill,
} from "./auto-tagging-backfill-operations";
import {
  loadAutoTaggingModelPreference,
  loadProviderRuntimeModels,
  requireAiProvider,
  saveAutoTaggingModel,
} from "./auto-tagging-model-operations";
import {
  DELETE_RULE_QUESTION,
  deleteRule,
  saveRuleDraft,
  saveRuleEnabled,
} from "./auto-tagging-rule-operations";
import { openAutoTaggingSupportChat } from "./auto-tagging-support-operations";
import {
  loadTagsAndRules,
  type LoadedTagsAndRules,
} from "./auto-tagging-load-operations";
import {
  getCreatingRuleState,
  getEditingRuleState,
  getEditSnapshot,
  getInitialAutoTaggingManagerLogicState,
  getRuleListState,
  isSameDraft,
  type AutoTaggingManagerLogicDeps,
  type AutoTaggingManagerState,
  type AutoTaggingSaveMenuItem,
} from "./auto-tagging-manager-state";
import {
  AUTO_TAGGING_RULE_KINDS,
  buildSaveMenuItems,
  doesRuleUseAi,
  formatItemCount,
  getCurrentAiPromptCharacterCount,
  getExistingAddTagIds,
  getTotalAiPromptCharacterCount,
  MISSING_TAG_ENABLE_MESSAGE,
  toggleTagId,
  upsertLocalTag,
} from "./auto-tagging-manager-helpers";

export { AUTO_TAGGING_RULE_KINDS, getExistingAddTagIds };
export type { AutoTaggingManagerState, AutoTaggingSaveMenuItem };

type GlobalUILogic = ExtUIContextType["globalLogic"];
type AutoTaggingPluginState = GlobalUILogic["plugins"]["autoTagging"]["state"];

export class AutoTaggingManagerLogic extends Logic<
  AutoTaggingManagerLogicDeps,
  AutoTaggingManagerState,
  never,
  { confirmation: ConfirmationDialogPlugin }
> {
  private ready = false;
  private draftVersion = 0;
  /** Changes when the editor opens or leaves a rule, but not on an edit. */
  private editorId = 0;
  private readonly loadRequest = new LatestRequest(() => this.signal);
  private readonly scanCountRequest = new LatestRequest(() => this.signal);
  private readonly modelPreferenceRequest = new LatestRequest(
    () => this.signal,
  );
  private readonly providerModelsRequest = new LatestRequest(() => this.signal);
  constructor(deps: AutoTaggingManagerLogicDeps) {
    super({
      deps,
      plugins: { confirmation: () => new ConfirmationDialogPlugin({}) },
      initialState: getInitialAutoTaggingManagerLogicState(
        deps,
        deps.initialInputs,
      ),
    });
  }

  protected async onInitialize(): Promise<void> {
    this.ready = true;
    await this.openManager();
  }

  protected async onCleanup(): Promise<void> {
    this.cancelPendingReads();
  }

  private cancelPendingReads(): void {
    this.loadRequest.cancel();
    this.invalidateDraft();
    this.providerModelsRequest.cancel();
  }

  private invalidateDraft(): void {
    this.draftVersion++;
    this.modelPreferenceRequest.cancel();
    this.scanCountRequest.cancel();
    // The open question still shows the count that the user agreed to.
    if (
      !this.state.isAiBackfillConfirmOpen &&
      (this.state.fullLibraryScanCount !== null ||
        this.state.fullLibraryScanCountState !== "idle")
    ) {
      this.setState({
        fullLibraryScanCount: null,
        fullLibraryScanCountState: "idle",
      });
    }
  }

  private async openManager(): Promise<void> {
    if (this.currentInputs.isOpen === false) {
      return;
    }
    // The model picker needs the live AI provider connections and their
    // model lists, which the dashboard no longer loads at boot.
    void this.loadProviderRuntimeModels();
    if (
      this.currentInputs.initialCreateRule &&
      !this.currentInputs.initialRuleId
    ) {
      this.startCreatingRule(this.currentInputs.initialAddTagId);
    }
    await this.load();
  }

  protected onInputsChange(
    previous: Readonly<typeof this.currentInputs>,
  ): void {
    if (!this.ready) return;
    if (this.currentInputs.isOpen === false) {
      if (previous.isOpen !== false) {
        this.cancelPendingReads();
      }
      return;
    }
    if (
      this.currentInputs.isOpen === true &&
      (previous.isOpen !== true ||
        previous.initialRuleId !== this.currentInputs.initialRuleId ||
        previous.initialAddTagId !== this.currentInputs.initialAddTagId ||
        previous.initialCreateRule !== this.currentInputs.initialCreateRule)
    ) {
      this.cancelPendingReads();
      void this.openManager();
    }
  }

  get rules(): AutoTaggingRuleEntity[] {
    return this.deps.globalLogic.plugins.autoTagging.rules;
  }

  getRules(
    rulesById: AutoTaggingPluginState["rulesById"],
  ): AutoTaggingRuleEntity[] {
    return getAutoTaggingRules({ rulesById });
  }

  getSaveMenuReference(
    referenceRect: DOMRect | null,
  ): { getBoundingClientRect: () => DOMRect } | null {
    return referenceRect
      ? { getBoundingClientRect: () => referenceRect }
      : null;
  }

  get currentAiPromptCharacterCount(): number {
    return getCurrentAiPromptCharacterCount(this.state.rulesExpression);
  }

  get totalAiPromptCharacterCount(): number {
    return getTotalAiPromptCharacterCount(
      this.rules,
      this.state.editingRuleId,
      this.state.rulesExpression,
    );
  }

  /** Whether the draft rule has an AI prompt, which costs AI tokens per item. */
  ruleUsesAi(state: Readonly<AutoTaggingManagerState>): boolean {
    return doesRuleUseAi(state.rulesExpression);
  }

  getSaveMenuItems(
    state: Readonly<AutoTaggingManagerState>,
  ): AutoTaggingSaveMenuItem[] {
    return buildSaveMenuItems(state, {
      onFutureSaves: () => void this.saveCurrentRuleAndCloseMenu(),
      onFullLibrary: this.applyToFullLibrary,
    });
  }

  getFullLibraryScanLabel(state: Readonly<AutoTaggingManagerState>): string {
    return `Scans ${formatItemCount(state.fullLibraryScanCount ?? 0)}`;
  }

  getAiBackfillConfirmTitle(state: Readonly<AutoTaggingManagerState>): string {
    return `This will analyse ${formatItemCount(state.fullLibraryScanCount ?? 0)}`;
  }

  async load(): Promise<void> {
    if (this.currentInputs.isOpen === false) return;
    const draft = this.draftVersion;
    const signal = this.loadRequest.start();
    if (signal.aborted) return;
    this.setState({
      loadState: "running",
      loadError: null,
      errorMessage: null,
    });
    const outcome = await runTask({
      name: "load",
      signal,
      deps: this.deps,
      task: () =>
        loadTagsAndRules(this.deps, {
          signal,
          onLoaded: (data) => this.applyLoadedData(data, draft),
          onFailed: (message) =>
            this.setState({
              loadState: "error",
              loadError: message,
              errorMessage: message,
            }),
        }),
    });
    if (
      outcome.kind === "defect" &&
      !signal.aborted &&
      this.state.loadState === "running"
    ) {
      this.setState({
        loadState: "error",
        loadError: outcome.message,
        errorMessage: outcome.message,
      });
    }
  }

  private applyLoadedData(
    { tags, rules }: LoadedTagsAndRules,
    draft: number,
  ): void {
    this.setState({ tags });
    if (draft === this.draftVersion) {
      const { initialRuleId, initialAddTagId } = this.currentInputs;
      const initialRule = initialRuleId
        ? rules.find((candidate) => candidate.id === initialRuleId)
        : undefined;
      if (initialRule) {
        this.editRule(initialRule.id);
      } else if (initialAddTagId) {
        this.startCreatingRule(initialAddTagId);
      }
    }
    if (this.state.loadState === "running") {
      this.setState({ loadState: "success" });
    }
  }

  private setDraftFromRule(rule: AutoTaggingRuleEntity): void {
    this.editorId++;
    this.invalidateDraft();
    this.setState(getEditingRuleState(this.state, rule));
  }

  openBackfillQueue = () => {
    this.setState({ isBackfillQueueOpen: true });
  };

  closeBackfillQueue = () => {
    this.setState({ isBackfillQueueOpen: false });
  };

  isEditorDirty = (): boolean =>
    this.state.mode === "edit" &&
    this.state.editSnapshot != null &&
    getEditSnapshot(this.state) !== this.state.editSnapshot;

  /**
   * Closes at once when nothing changed; otherwise asks over the editor
   * and returns false, closing only after a confirmed discard.
   */
  requestClose = (): boolean => {
    if (!this.isEditorDirty()) return true;
    void this.confirmDiscard(() => this.currentInputs.onClose());
    return false;
  };

  close = (): void => {
    if (this.requestClose()) this.currentInputs.onClose();
  };

  goBack = (): void => {
    if (!this.isEditorDirty()) {
      this.showList();
      return;
    }
    void this.confirmDiscard(this.showList);
  };

  private confirmDiscard = async (discard: () => void): Promise<void> => {
    const confirmed = await this.plugins.confirmation.request({
      title: "Discard unsaved edits?",
      description: "Your changes to this rule will be lost.",
      confirmLabel: "Discard",
    });
    if (!this.signal.aborted && confirmed) discard();
  };

  showList = () => {
    this.editorId++;
    this.invalidateDraft();
    if (this.currentInputs.inline) {
      this.currentInputs.onClose();
      return;
    }
    this.setState(getRuleListState());
  };

  startCreatingRule = (initialAddTagId?: string | null) => {
    this.editorId++;
    this.invalidateDraft();
    this.setState(getCreatingRuleState(this.state, initialAddTagId));
  };

  /** Optimistic: flips the switch first, then saves; reverts on failure. */
  setRuleEnabled = async (ruleId: string, enabled: boolean) => {
    // The database refuses it too: a rule without a tag stays off.
    if (enabled && this.rules.find((rule) => rule.id === ruleId)?.missing_tag) {
      this.setState({ errorMessage: MISSING_TAG_ENABLE_MESSAGE });
      return;
    }
    await runTask({
      name: "setRuleEnabled",
      deps: this.deps,
      task: () =>
        saveRuleEnabled(this.deps, {
          ruleId,
          enabled,
          getEnabledOverrides: () => this.state.enabledOverrides,
          applyPatch: (patch) => this.setState(patch),
        }),
    });
  };

  editRule = (ruleId: string) => {
    const rule = this.rules.find((candidate) => candidate.id === ruleId);
    if (rule) {
      this.setDraftFromRule(rule);
    }
  };

  setEnabled = (enabled: boolean) => {
    this.invalidateDraft();
    this.setState({ enabled });
  };
  setRulesExpression = (rulesExpression: RuleExpression | null) => {
    this.invalidateDraft();
    this.setState({ rulesExpression });
  };

  setRulesTextError = (rulesTextError: string | null) => {
    // The text that cannot be read is an edit too, but gives no expression.
    if (rulesTextError != null) this.invalidateDraft();
    this.setState({ rulesTextError });
  };

  /** Blocks AI prompts when provider connections load successfully and none is connected. */
  canUseRuleKind = (kind: RuleConditionKind): boolean => {
    return kind !== "ai" || requireAiProvider(this.deps.globalLogic);
  };

  toggleAddTag = (tagId: string) => {
    this.invalidateDraft();
    this.setState({ addTagIds: toggleTagId(this.state.addTagIds, tagId) });
  };

  selectAddTag = (tag: TagEntity) => {
    this.setState({ tags: upsertLocalTag(this.state.tags, tag) });
    this.toggleAddTag(tag.id);
  };

  openSaveMenu = (referenceRect: DOMRect): void => {
    this.setState({ saveMenuReferenceRect: referenceRect });
    void this.countFullLibraryScanItems();
  };

  openSaveMenuFromButton = (event: { currentTarget: HTMLElement }): void => {
    this.openSaveMenu(event.currentTarget.getBoundingClientRect());
  };

  closeSaveMenu = (): void => {
    this.scanCountRequest.cancel();
    this.setState({ saveMenuReferenceRect: null });
  };

  private async countFullLibraryScanItems(): Promise<void> {
    if (this.currentInputs.isOpen === false) return;
    const signal = this.scanCountRequest.start();
    if (signal.aborted) return;
    this.setState({
      fullLibraryScanCount: null,
      fullLibraryScanCountState: "loading",
    });
    await runTask({
      name: "countFullLibraryScanItems",
      signal,
      deps: this.deps,
      task: () =>
        countFullLibraryScanItems(this.deps, {
          signal,
          applyPatch: (patch) => this.setState(patch),
        }),
    });
  }

  /**
   * Applies the rule to the full library at once, or first asks when its AI
   * prompt would analyse each matching item.
   */
  applyToFullLibrary = (): void => {
    this.closeSaveMenu();
    if (!this.ruleUsesAi(this.state)) {
      void this.saveAndEnqueueFullLibraryBackfill();
      return;
    }
    this.setState({
      isAiBackfillConfirmOpen: true,
      modelPreferenceError: null,
    });
    void this.loadProviderRuntimeModels();
    void this.loadAutoTaggingModelPreference();
  };

  cancelAiBackfill = (): void => {
    this.modelPreferenceRequest.cancel();
    this.providerModelsRequest.cancel();
    this.setState({
      isAiBackfillConfirmOpen: false,
      isModelSelectOpen: false,
    });
  };

  setModelSelectElement = (element: HTMLButtonElement | null): void => {
    if (this.state.modelSelectElement === element) return;
    this.setState({ modelSelectElement: element });
  };

  closeModelSelect = (): void => {
    this.setState({ isModelSelectOpen: false });
  };

  /** Opening goes through this Logic; closing goes to the select's overlay, which may refuse it. */
  handleModelSelectOpenChange = <Details>(
    open: boolean,
    details: Details,
    overlay: { onOpenChange(open: boolean, details: Details): void },
  ): void => {
    if (open) this.setState({ isModelSelectOpen: true });
    else overlay.onOpenChange(open, details);
  };

  confirmAiBackfill = (): void => {
    void this.saveAndEnqueueFullLibraryBackfill();
  };

  private async saveAndEnqueueFullLibraryBackfill(): Promise<void> {
    const signal = this.signal;
    const expectedUserId = this.deps.globalLogic.state.user?.id;
    await this.executeTask("fullLibraryApply", () =>
      Effect.uninterruptible(
        Effect.gen({ self: this }, function* () {
          const ruleId = yield* this.saveCurrentRuleEffect();
          if (!ruleId) {
            if (signal.aborted) return;
            // The save showed its own error at the top of the overlay.
            this.setState({
              isAiBackfillConfirmOpen: false,
              isModelSelectOpen: false,
            });
            return;
          }
          yield* enqueueFullLibraryBackfill(this.deps, {
            ruleId,
            expectedUserId,
            applyPatch: (patch) => {
              if (!signal.aborted) this.setState(patch);
            },
          });
        }),
      ),
    );
  }

  private async loadProviderRuntimeModels(): Promise<void> {
    if (this.currentInputs.isOpen === false) return;
    const signal = this.providerModelsRequest.start();
    if (signal.aborted) return;
    await runTask({
      name: "loadProviderRuntimeModels",
      signal,
      deps: this.deps,
      task: () =>
        loadProviderRuntimeModels(this.deps, {
          signal,
          applyPatch: (patch) => this.setState(patch),
        }),
    });
  }

  private async loadAutoTaggingModelPreference(): Promise<void> {
    if (
      this.currentInputs.isOpen === false ||
      this.state.modelPreferenceState === "running"
    ) {
      return;
    }
    const signal = this.modelPreferenceRequest.start();
    if (signal.aborted) return;
    await runTask({
      name: "loadAutoTaggingModelPreference",
      signal,
      deps: this.deps,
      task: () =>
        loadAutoTaggingModelPreference(this.deps, {
          signal,
          applyPatch: (patch) => this.setState(patch),
        }),
    });
  }

  /**
   * Optimistic: shows the picked model at once and saves it as the
   * auto-tagging model in Settings; restores the previous one on failure.
   */
  selectAutoTaggingModel = (value: string | number | null): void => {
    if (
      value === null ||
      !parseProviderRuntimeModelSelectionValue(String(value))
    ) {
      return;
    }
    void this.updateAutoTaggingModel(String(value));
  };

  private async updateAutoTaggingModel(modelId: string): Promise<void> {
    await this.executeTask("modelPreference", () => {
      this.modelPreferenceRequest.cancel();
      return saveAutoTaggingModel(this.deps, {
        modelId,
        previous: this.state.autoTaggingModelPreference,
        signal: this.signal,
        applyPatch: (patch) => this.setState(patch),
      });
    });
  }

  openSupportChat = (event: { currentTarget: Element }): void => {
    const anchor = event.currentTarget;
    void this.executeTask("support", () =>
      openAutoTaggingSupportChat(this.deps, {
        anchor,
        supportChat: this.currentInputs.uiCapabilities.supportChat,
      }),
    );
  };

  /** Deletes the rule that was open when the question appeared. */
  confirmDeleteCurrentRule = async (): Promise<void> => {
    const ruleId = this.state.editingRuleId;
    if (!ruleId) return;
    const { editorId: editor, signal } = this;
    const isSameAccount = trackAccount(() => this.deps.globalLogic.state);
    const confirmed =
      await this.plugins.confirmation.request(DELETE_RULE_QUESTION);
    if (!confirmed || signal.aborted || !isSameAccount()) return;
    await this.executeTask("save", () =>
      deleteRule(this.deps, {
        ruleId,
        onError: (errorMessage) => {
          if (!signal.aborted) this.setState({ errorMessage });
        },
        onDeleted: () => {
          if (!signal.aborted && editor === this.editorId) this.showList();
        },
      }),
    );
  };

  startCreatingRuleFromButton = (): void => {
    this.startCreatingRule();
  };

  closeQueueAndStartCreatingRule = (): void => {
    this.closeBackfillQueue();
    this.startCreatingRule();
  };

  private async saveCurrentRuleAndCloseMenu(): Promise<string | null> {
    const ruleId = await this.saveCurrentRule();
    if (!this.signal.aborted && ruleId) {
      this.closeSaveMenu();
    }
    return ruleId;
  }

  saveCurrentRule = (): Promise<string | null> =>
    runBoundaryEffect(this.saveCurrentRuleEffect());

  private saveCurrentRuleEffect(): Effect.Effect<string | null> {
    return Effect.gen({ self: this }, function* () {
      let savedRuleId: string | null = null;
      const { editorId: editor, state: saved, signal } = this;
      const save = saveRuleDraft(this.deps, {
        state: saved,
        onError: (errorMessage) => {
          if (!signal.aborted) this.setState({ errorMessage });
        },
        onSaved: (id) => {
          savedRuleId = id;
          if (signal.aborted || editor !== this.editorId) return;
          if (isSameDraft(saved, this.state)) {
            this.showList();
            return;
          }
          // Newer edits stay open, and their save updates this rule.
          this.setState({
            editingRuleId: id,
            isCreatingRule: false,
            editSnapshot: getEditSnapshot(saved),
          });
        },
      });
      yield* Effect.promise(() => this.executeTask("save", () => save));
      return savedRuleId;
    });
  }
}
