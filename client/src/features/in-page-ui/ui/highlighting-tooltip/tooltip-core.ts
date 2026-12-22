import type { Effect } from "effect";
import type {
  LogicInputs,
  TaskName,
} from "@app/common/features/core/logic/logic";
import type {
  BaseGlobalUILogicType,
  ExtUIContextType,
} from "@/features/core/live/ui/types";
import type { HighlightingTooltipLogicState } from "./floating-style-types";

interface HighlightingTooltipLogicDependencies extends ExtUIContextType<BaseGlobalUILogicType> {
  sendMessageButtonResetTimeout?: number;
  sayHelloFakeTimeout?: number;
  ownerDocument?: Document;
  ownerWindow?: Window;
  portalRoot?: HTMLElement;
}

/** The deps that the HighlightingTooltipLogic receives. */
export type HighlightingTooltipDeps = Pick<
  HighlightingTooltipLogicDependencies,
  "services" | "globalLogic" | "bgModules" | "storage"
> & {
  initialInputs: Omit<
    HighlightingTooltipLogicDependencies,
    "services" | "globalLogic" | "bgModules" | "storage" | "globalState"
  >;
};

export type AskAISource = "highlight-tooltip" | "context-menu" | "shortcut";

/**
 * The parts of the HighlightingTooltipLogic that its modules use. The Logic
 * owns the state, the signals and the inputs; each module picks only the parts
 * it calls.
 */
export interface HighlightingTooltipCore {
  readonly deps: HighlightingTooltipDeps;
  getState(): Readonly<HighlightingTooltipLogicState>;
  setState(updates: Partial<HighlightingTooltipLogicState>): void;
  /** The signal of the current run. A restart replaces it. */
  getSignal(): AbortSignal;
  /** The signal of the current connection. A disconnect aborts it. */
  getConnectionSignal(): AbortSignal;
  getInputs(): LogicInputs<HighlightingTooltipDeps>;
  executeTask<E>(
    name: TaskName<HighlightingTooltipLogicState>,
    task: () => Promise<void> | Effect.Effect<void, E>,
  ): Promise<void>;
  getOwnerDocument(): Document;
  getOwnerWindow(): Window["window"];
}
