import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { Effect, Result } from "effect";
import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";
import type { AutoTaggingRuleEntity } from "@app/common/features/page-interactions/types";
import type { PageInteractionsBackgroundRemoteInterface } from "@/features/page-interactions/logic/types";
import { cacheRead, runCacheRead } from "@/features/core/utils/cache-read";
import { isExpectedLoggedOutLoadError } from "@/features/core/utils/is-expected-logged-out-load-error";
import type { AutoTaggingGlobalLogicPluginState } from "../types";
import { getAutoTaggingRules } from "../utils/get-auto-tagging-rules";
import { withRpcSignal } from "../utils/with-rpc-signal";

type AutoTaggingPageInteractions = Pick<
  PageInteractionsBackgroundRemoteInterface,
  | "getAutoTaggingRules"
  | "createAutoTaggingRule"
  | "updateAutoTaggingRule"
  | "deleteAutoTaggingRule"
>;

interface AutoTaggingGlobalLogicPluginDependencies {
  pageInteractions: AutoTaggingPageInteractions;
}

export class AutoTaggingGlobalPlugin extends LogicPlugin<
  AutoTaggingGlobalLogicPluginDependencies,
  AutoTaggingGlobalLogicPluginState
> {
  private readonly reads = new LatestRequest(() => this.signal);
  private pendingLoad: Promise<AutoTaggingRuleEntity[]> | null = null;
  private latestLoad: Promise<AutoTaggingRuleEntity[]> | null = null;

  applyViewerBridgeSnapshot(
    update: Partial<AutoTaggingGlobalLogicPluginState>,
  ): void {
    this.setState(update);
  }

  constructor(deps: AutoTaggingGlobalLogicPluginDependencies) {
    super({
      deps,
      initialState: {
        loadState: "pristine",
        loadError: null,
        rulesById: {},
      },
    });
  }

  get rules(): AutoTaggingRuleEntity[] {
    return getAutoTaggingRules(this.state);
  }

  protected async onCleanup(): Promise<void> {
    this.reads.cancel();
    this.pendingLoad = null;
    this.latestLoad = null;
  }

  loadRulesIntoCache = async (
    options: { force?: boolean } = {},
  ): Promise<AutoTaggingRuleEntity[]> => {
    if (!options.force) {
      if (this.state?.loadState === "success") {
        return this.rules;
      }
      if (this.pendingLoad) {
        return this.pendingLoad;
      }
    }

    return this.refreshRules(this.reads.start());
  };

  /** A caller whose read was replaced gets the result of the newest read. */
  private refreshRules(signal: AbortSignal): Promise<AutoTaggingRuleEntity[]> {
    const load: Promise<AutoTaggingRuleEntity[]> = this.readRules(signal)
      .catch((error: unknown) => {
        if (signal.aborted && this.latestLoad && this.latestLoad !== load) {
          return this.latestLoad;
        }
        throw error;
      })
      .finally(() => {
        if (this.pendingLoad === load) this.pendingLoad = null;
      });
    this.pendingLoad = load;
    this.latestLoad = load;
    return load;
  }

  private readRules(signal: AbortSignal): Promise<AutoTaggingRuleEntity[]> {
    this.setState({ loadState: "running", loadError: null });
    return runCacheRead(
      Effect.gen({ self: this }, function* () {
        const result = yield* Effect.result(
          cacheRead((readSignal) =>
            withRpcSignal(
              this.deps.pageInteractions,
              readSignal,
            ).getAutoTaggingRules(),
          ),
        );
        if (Result.isSuccess(result)) {
          const rules = result.success;
          if (signal.aborted) {
            return rules;
          }
          this.setState({
            loadState: "success",
            loadError: null,
            rulesById: Object.fromEntries(rules.map((rule) => [rule.id, rule])),
          });
          return rules;
        }
        const error = result.failure;
        if (signal.aborted) {
          return yield* Effect.fail(error);
        }
        if (isExpectedLoggedOutLoadError(error)) {
          this.setState({
            loadState: "pristine",
            loadError: null,
            rulesById: {},
          });
          return [];
        }
        this.setState({
          loadState: "error",
          loadError: error instanceof Error ? error.message : String(error),
        });
        return yield* Effect.fail(error);
      }),
      signal,
    );
  }

  /** A cancelled refresh cannot undo the rule that the server accepted. */
  private async refreshAfterWrite(owner: AbortSignal): Promise<void> {
    if (owner.aborted) return;
    const signal = this.reads.start();
    try {
      await this.refreshRules(signal);
    } catch (error) {
      if (signal.aborted && error === signal.reason) return;
      throw error;
    }
  }

  createRule = async (data: {
    tag_id?: string;
    add_tag_ids?: string[];
    enabled?: boolean;
    text_queries?: string[];
    ai_prompt?: string | null;
    content_types?: AutoTaggingRuleEntity["content_types"];
    condition_expression?: AutoTaggingRuleEntity["condition_expression"];
  }): Promise<string> => {
    const owner = this.signal;
    const result = await this.deps.pageInteractions.createAutoTaggingRule({
      data,
    });
    await this.refreshAfterWrite(owner);
    return result.ruleId;
  };

  /** Rule W: rule writes finish even after plugin cleanup. */
  updateRule = async (
    ruleId: string,
    data: Partial<
      Pick<
        AutoTaggingRuleEntity,
        | "tag_id"
        | "add_tag_ids"
        | "enabled"
        | "text_queries"
        | "ai_prompt"
        | "content_types"
        | "condition_expression"
      >
    >,
  ): Promise<void> => {
    const owner = this.signal;
    await this.deps.pageInteractions.updateAutoTaggingRule({
      ruleId,
      data,
    });
    await this.refreshAfterWrite(owner);
  };

  /** Rule W: rule writes finish even after plugin cleanup. */
  deleteRule = async (ruleId: string): Promise<void> => {
    const owner = this.signal;
    await this.deps.pageInteractions.deleteAutoTaggingRule({
      ruleId,
    });
    await this.refreshAfterWrite(owner);
  };
}
