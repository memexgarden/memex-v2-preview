import { Logic } from "@app/common/features/core/logic/logic";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { ConfirmationDialogLogic } from "@/features/core/ui/components/confirmation-dialog/logic";
import { LatestRequest } from "@/features/cancellation";
import type {
  AutoTaggingRuleEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import { parseProviderRuntimeModelSelectionValue } from "@app/common/features/ai-runtime/model-selection";
import type { ExtUIContextType } from "@/ui-scripts/types";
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
  type AutoTaggingManagerDependencies,
  type AutoTaggingManagerLogicDeps,
  type AutoTaggingManagerState,
  type AutoTaggingSaveMenuItem,
} from "./auto-tagging-manager-state";
import {
  AUTO_TAGGING_RULE_KINDS,
  buildAutoTaggingRuleData,
  buildSaveMenuItems,
  doesRuleUseAi,
  formatItemCount,
  getCurrentAiPromptCharacterCount,
  getExistingAddTagIds,
  getRuleDraftError,
  getTotalAiPromptCharacterCount,
  hasAiCondition,
  MISSING_TAG_ENABLE_MESSAGE,
  normalizeErrorMessage,
  toggleTagId,
  upsertLocalTag,
} from "./auto-tagging-manager-helpers";

export { AUTO_TAGGING_RULE_KINDS, getExistingAddTagIds };
export type {
  AutoTaggingManagerDependencies,
  AutoTaggingManagerState,
  AutoTaggingSaveMenuItem,
};

type GlobalUILogic = ExtUIContextType["globalLogic"];
type AutoTaggingPluginState = GlobalUILogic["plugins"]["autoTagging"]["state"];

export class AutoTaggingManagerLogic extends Logic<
  AutoTaggingManagerLogicDeps,
  AutoTaggingManagerState,
  never,
  { confirmation: ConfirmationDialogLogic }
> {
  private ready = false;
  private loadRequest = new LatestRequest(this.signal);
  private scanCountRequest = new LatestRequest(this.signal);
  private modelPreferenceRequest = new LatestRequest(this.signal);
  constructor(deps: AutoTaggingManagerLogicDeps) {
    super({
      deps,
      plugins: { confirmation: () => new ConfirmationDialogLogic({}) },
      initialState: getInitialAutoTaggingManagerLogicState(
        deps,
        deps.initialInputs,
      ),
    });
  }

  protected async onInitialize(): Promise<void> {
    this.loadRequest = new LatestRequest(this.signal);
    this.scanCountRequest = new LatestRequest(this.signal);
    this.modelPreferenceRequest = new LatestRequest(this.signal);
    this.ready = true;
    await this.openManager();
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
    if (
      this.ready &&
      this.currentInputs.isOpen === true &&
      (previous.isOpen !== true ||
        previous.initialRuleId !== this.currentInputs.initialRuleId ||
        previous.initialAddTagId !== this.currentInputs.initialAddTagId ||
        previous.initialCreateRule !== this.currentInputs.initialCreateRule)
    ) {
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
          onLoaded: (data) => this.applyLoadedData(data, signal),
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
    signal: AbortSignal,
  ): void {
    this.setState({ tags });
    const { initialRuleId, initialAddTagId } = this.currentInputs;
    const initialRule = initialRuleId
      ? rules.find((candidate) => candidate.id === initialRuleId)
      : undefined;
    if (initialRule) {
      this.editRule(initialRule.id);
    } else if (initialAddTagId) {
      this.startCreatingRule(initialAddTagId);
    }
    if (!signal.aborted && this.state.loadState === "running") {
      this.setState({ loadState: "success" });
    }
  }

  private setDraftFromRule(rule: AutoTaggingRuleEntity): void {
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
    if (confirmed) discard();
  };

  showList = () => {
    if (this.currentInputs.inline) {
      this.currentInputs.onClose();
      return;
    }
    this.setState(getRuleListState());
  };

  startCreatingRule = (initialAddTagId?: string | null) => {
    this.setState(getCreatingRuleState(this.state, initialAddTagId));
  };

  /** Optimistic: flips the switch first, then saves; reverts on failure. */
  setRuleEnabled = async (ruleId: string, enabled: boolean) => {
    // The database refuses it too: a rule without a tag stays off.
    if (enabled && this.rules.find((rule) => rule.id === ruleId)?.missing_tag) {
      this.setState({ errorMessage: MISSING_TAG_ENABLE_MESSAGE });
      return;
    }
    this.setState({
      enabledOverrides: {
        ...this.state.enabledOverrides,
        [ruleId]: enabled,
      },
      errorMessage: null,
    });
    try {
      await this.deps.globalLogic.plugins.autoTagging.updateRule(ruleId, {
        enabled,
      });
    } catch (error) {
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: a user write that failed is also reported after cleanup.
      this.deps.bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error,
        options: {
          context: "Auto-tagging rule enable toggle failed",
          errorClass: "red",
        },
      });
      const { [ruleId]: _reverted, ...enabledOverrides } =
        this.state.enabledOverrides;
      this.setState({
        enabledOverrides,
        errorMessage: `Could not ${enabled ? "enable" : "disable"} the rule: ${normalizeErrorMessage(error)}`,
      });
    }
  };

  editRule = (ruleId: string) => {
    const rule = this.rules.find((candidate) => candidate.id === ruleId);
    if (rule) {
      this.setDraftFromRule(rule);
    }
  };

  setEnabled = (enabled: boolean) => this.setState({ enabled });
  setRulesExpression = (rulesExpression: RuleExpression | null) =>
    this.setState({ rulesExpression });

  setRulesTextError = (rulesTextError: string | null) =>
    this.setState({ rulesTextError });

  /** Blocks AI prompts when provider connections load successfully and none is connected. */
  canUseRuleKind = (kind: RuleConditionKind): boolean => {
    return kind !== "ai" || requireAiProvider(this.deps.globalLogic);
  };

  toggleAddTag = (tagId: string) => {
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
    this.setState({ saveMenuReferenceRect: null });
  };

  private async countFullLibraryScanItems(): Promise<void> {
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
    await this.executeTask("fullLibraryApply", async () => {
      const ruleId = await this.saveCurrentRule();
      if (!ruleId) {
        // The save showed its own error at the top of the overlay.
        this.setState({
          isAiBackfillConfirmOpen: false,
          isModelSelectOpen: false,
        });
        return;
      }
      await enqueueFullLibraryBackfill(this.deps, {
        ruleId,
        applyPatch: (patch) => this.setState(patch),
      });
    });
  }

  private loadProviderRuntimeModels(): Promise<void> {
    return loadProviderRuntimeModels(this.deps, {
      signal: this.signal,
      applyPatch: (patch) => this.setState(patch),
    });
  }

  private async loadAutoTaggingModelPreference(): Promise<void> {
    if (this.state.modelPreferenceState === "running") return;
    await loadAutoTaggingModelPreference(this.deps, {
      signal: this.modelPreferenceRequest.start(),
      applyPatch: (patch) => this.setState(patch),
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
    await this.executeTask("modelPreference", async () => {
      this.modelPreferenceRequest.cancel();
      await saveAutoTaggingModel(this.deps, {
        modelId,
        previous: this.state.autoTaggingModelPreference,
        signal: this.signal,
        applyPatch: (patch) => this.setState(patch),
      });
    });
  }

  openSupportChat = (event: { currentTarget: Element }): void => {
    const anchor = event.currentTarget;
    void this.executeTask("support", async () => {
      await openAutoTaggingSupportChat(this.deps, {
        anchor,
        supportChat: this.currentInputs.uiCapabilities.supportChat,
      });
    });
  };

  confirmDeleteCurrentRule = async (): Promise<void> => {
    if (
      !(await this.plugins.confirmation.request({
        title: "Delete auto-tag rule",
        description: "Delete this auto-tag rule?",
        confirmLabel: "Delete",
      }))
    ) {
      return;
    }
    await this.deleteCurrentRule();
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
    if (ruleId) {
      this.closeSaveMenu();
    }
    return ruleId;
  }

  saveCurrentRule = async (): Promise<string | null> => {
    let savedRuleId: string | null = null;
    await this.executeTask("save", async () => {
      const addTagIds = getExistingAddTagIds(this.state);
      const draftError = getRuleDraftError(this.state, addTagIds);
      if (draftError) {
        this.setState({ errorMessage: draftError });
        throw new Error(draftError);
      }

      // The designer starts with an AI prompt condition, so the check
      // that runs when a condition becomes an AI prompt is not enough.
      if (
        hasAiCondition(this.state.rulesExpression) &&
        !this.canUseRuleKind("ai")
      ) {
        throw new Error("An AI prompt rule needs an AI subscription.");
      }

      this.setState({ errorMessage: null });
      const data = buildAutoTaggingRuleData(this.state, addTagIds);
      const editingRuleId = this.state.editingRuleId;
      const signal = this.signal;
      try {
        if (this.state.isCreatingRule || !editingRuleId) {
          const ruleId =
            await this.deps.globalLogic.plugins.autoTagging.createRule(data);
          savedRuleId = ruleId;
          if (signal.aborted) return;
          this.setState({
            editingRuleId: ruleId,
            isCreatingRule: false,
          });
          this.showList();
        } else {
          await this.deps.globalLogic.plugins.autoTagging.updateRule(
            editingRuleId,
            data,
          );
          savedRuleId = editingRuleId;
          if (signal.aborted) return;
          if (this.state.editingRuleId === editingRuleId) {
            this.showList();
          }
        }
      } catch (error) {
        this.deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "Could not save auto-tagging rule",
            errorClass: "red",
          },
        });
        if (!signal.aborted) {
          this.setState({
            errorMessage: normalizeErrorMessage(error),
          });
        }
        throw new Error(normalizeErrorMessage(error), { cause: error });
      }
    });
    return savedRuleId;
  };

  deleteCurrentRule = async () => {
    const ruleId = this.state.editingRuleId;
    if (!ruleId) return;
    await this.executeTask("save", async () => {
      this.setState({ errorMessage: null });
      try {
        await this.deps.globalLogic.plugins.autoTagging.deleteRule(ruleId);
        if (this.signal.aborted) return;
        this.showList();
      } catch (error) {
        this.setState({
          errorMessage: normalizeErrorMessage(error),
        });
        throw new Error(normalizeErrorMessage(error));
      }
    });
  };
}
