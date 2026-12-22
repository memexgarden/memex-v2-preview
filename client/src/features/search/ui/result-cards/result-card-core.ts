import type {
  LogicInputs,
  TaskName,
} from "@app/common/features/core/logic/logic";
import type {
  ResultCardLogicDependencies,
  ResultCardLogicState,
} from "./logic-state";

export type ResultCardDeps = { initialInputs: ResultCardLogicDependencies };

/**
 * The parts of the ResultCardShellLogic that its modules use. The Logic owns
 * the state, the signal and the inputs; each module picks only the parts it
 * calls.
 */
export interface ResultCardCore {
  getState(): Readonly<ResultCardLogicState>;
  setState(updates: Partial<ResultCardLogicState>): void;
  /** Sets the state and the state of the quoted post that follows from it. */
  commitState(updates: Partial<ResultCardLogicState>): void;
  /** The signal of the current run. A restart replaces it. */
  getSignal(): AbortSignal;
  getInputs(): LogicInputs<ResultCardDeps>;
  executeTask(
    name: TaskName<ResultCardLogicState>,
    task: () => Promise<void>,
  ): Promise<void>;
  /** When the open action sheet opened, 0 while it is closed. */
  getMobileActionSheetOpenedAt(): number;
  setResultCardHovered(isResultCardHovered: boolean): void;
}
