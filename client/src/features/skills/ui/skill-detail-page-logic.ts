import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { Effect } from "effect";
import { marked } from "marked";
import type { ErrorHandlingServiceInterface } from "@/features/error-handling/services/types";
import type { SkillDetail, SkillMetadata } from "../types";
import type { ClipboardServiceInterface } from "@/features/ui-environment/services/types";

export interface SkillDetailState {
  detail: SkillDetail | null;
  loadState: TaskState;
  loadError: "not-found" | "load-failed" | null;
  copyState: "idle" | "copied" | "error";
  copySkillState: TaskState;
  copySkillError: string | null;
  activeTab: "how-to-use" | "skill";
  howToUseHtml: string;
}

type SkillDetailPageLogicProps = {
  skillId: string | undefined;
  clipboardService: ClipboardServiceInterface;
};

type SkillDetailPageLogicDeps = {
  /** The library is a separate download, which can fail. */
  loadSkillLibrary(): Promise<
    Pick<typeof import("../utils/library"), "loadSkillDetail">
  >;
  errorHandling: Pick<ErrorHandlingServiceInterface, "captureError">;
  initialInputs: SkillDetailPageLogicProps;
};

export class SkillDetailPageLogic extends Logic<
  SkillDetailPageLogicDeps,
  SkillDetailState
> {
  protected onInputsChange(previous: SkillDetailPageLogicProps): void {
    if (
      this.detailRequests &&
      previous.skillId !== this.currentInputs.skillId
    ) {
      void this.refreshSkillDetailPage(this.detailRequests.start());
    }
  }

  private copyResetTimeout: number | null = null;
  private detailRequests?: LatestRequest;

  constructor(deps: SkillDetailPageLogicDeps) {
    super({
      deps,

      initialState: {
        detail: null,
        loadState: "pristine",
        loadError: null,
        copyState: "idle",
        copySkillState: "pristine",
        copySkillError: null,
        activeTab: "how-to-use",
        howToUseHtml: "",
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    this.detailRequests = new LatestRequest(this.signal);
    await this.refreshSkillDetailPage(this.detailRequests.start());
  }

  private async refreshSkillDetailPage(signal: AbortSignal): Promise<void> {
    if (this.copyResetTimeout != null) {
      window.clearTimeout(this.copyResetTimeout);
      this.copyResetTimeout = null;
    }
    // A copy of the previous skill can still run.
    this.setState({ copySkillState: "pristine", copySkillError: null });
    const skillId = this.currentInputs.skillId;
    if (skillId == null) {
      this.setState({
        detail: null,
        loadState: "error",
        loadError: "not-found",
        copyState: "idle",
      });
      return;
    }

    this.setState({
      detail: null,
      loadState: "running",
      loadError: null,
      copyState: "idle",
    });
    const outcome = await runTask({
      name: "load",
      deps: this.deps,
      signal,
      task: () =>
        Effect.gen({ self: this }, function* () {
          const { loadSkillDetail } = yield* Effect.tryPromise({
            try: () => this.deps.loadSkillLibrary(),
            catch: (error) => error,
          });
          const detail = yield* loadSkillDetail(skillId);
          if (signal.aborted) return;
          this.showDetail(detail);
        }),
    });
    if (signal.aborted) return;
    if (outcome.kind !== "error" && outcome.kind !== "defect") return;
    this.deps.errorHandling.captureError(outcome.error, {
      context: "Load public skill detail",
      errorClass: "red",
    });
    this.setState({
      detail: null,
      loadState: "error",
      loadError: "load-failed",
      copyState: "idle",
    });
  }

  private showDetail(detail: SkillDetail | null): void {
    this.setState({
      detail,
      loadState: detail == null ? "error" : "success",
      loadError: detail == null ? "not-found" : null,
      copyState: "idle",
      activeTab: "how-to-use",
      howToUseHtml:
        detail == null ? "" : this.renderHowToUseHtml(detail.metadata),
    });
  }

  protected async onCleanup(): Promise<void> {
    this.detailRequests = undefined;
    if (this.copyResetTimeout != null)
      window.clearTimeout(this.copyResetTimeout);
  }

  setActiveTab = (activeTab: SkillDetailState["activeTab"]) =>
    this.setState({ activeTab });

  copySkill = () => {
    const detail = this.state.detail;
    if (detail == null) return;

    void this.executeTask("copySkill", () => this.copySkillEffect(detail));
  };

  private copySkillEffect(detail: SkillDetail): Effect.Effect<void, unknown> {
    const showResult = (copyState: "copied" | "error") =>
      Effect.sync(() => {
        if (this.state.detail === detail) this.setCopyState(copyState);
      });
    return Effect.tryPromise({
      try: () =>
        this.currentInputs.clipboardService.copyText(detail.markdown, {
          selectionFallback: "after-api-unavailable",
        }),
      catch: (error) => error,
    }).pipe(
      Effect.tap(() => showResult("copied")),
      Effect.tapError(() => showResult("error")),
    );
  }

  private setCopyState(copyState: SkillDetailState["copyState"]) {
    if (this.copyResetTimeout != null)
      window.clearTimeout(this.copyResetTimeout);
    this.setState({ copyState });
    if (copyState === "copied") {
      this.copyResetTimeout = window.setTimeout(() => {
        this.copyResetTimeout = null;
        this.setState({ copyState: "idle" });
      }, 1800);
    }
  }

  private renderHowToUseHtml(skill: SkillMetadata): string {
    return marked.parse(
      `# How to use ${skill.title}

Use this skill when you want an agent like Claude, OpenClaw, ChatGPT, or another assistant to work with your Memex second brain for this workflow.

## 1. Copy the skill

Open the **Skill** tab and copy the skill text. Add it to your agent as a reusable skill, project instruction, or prompt template.

## 2. Connect Memex

Give the agent access to the [Memex MCP](https://docs.memex.garden/for-agents/mcp) so it can search and fetch your saved sources.

## 3. Ask for the workflow

Tell the agent what you want to produce, then ask it to use Memex as the source layer for saved articles, annotations, notes, videos, tweets, PDFs, and related context.

## 4. Review sources

When the output depends on saved knowledge, ask the agent to include Memex source references and to fetch full content for the most important results before finalizing.
`,
      { async: false, gfm: true },
    );
  }
}
