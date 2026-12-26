import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { App } from "@/features/core/types";
import { getKeyDisplayString } from "./key-display-utils";

export interface KeyDisplayLogicState {
  formattedKeys: string[];
  formatKeysState: TaskState;
  formatKeysError: string | null;
}

export interface KeyDisplayLogicDependencies {
  keys: string[];
}

type KeyDisplayDeps = {
  bgModules: App["api"]["background"];
  logger: App["services"]["logger"];
  initialInputs: KeyDisplayLogicDependencies;
};

function sameKeys(left: string[], right: string[]): boolean {
  return (
    left.length === right.length &&
    left.every((key, index) => key === right[index])
  );
}

export class KeyDisplayLogic extends Logic<
  KeyDisplayDeps,
  KeyDisplayLogicState
> {
  constructor(deps: KeyDisplayDeps) {
    super({
      deps,
      initialState: {
        formattedKeys: [],
        formatKeysState: "pristine",
        formatKeysError: null,
      },
    });
  }

  protected onInitialize(): Promise<void> {
    return this.updateFormattedKeys();
  }

  protected onInputsChange(previous: KeyDisplayLogicDependencies): void {
    if (!sameKeys(previous.keys, this.currentInputs.keys)) {
      this.setState({ formattedKeys: [] });
      void this.updateFormattedKeys();
    }
  }

  private async updateFormattedKeys() {
    if (this.state.formatKeysState === "running") return;
    const signal = this.signal;
    let keys: string[];
    do {
      keys = this.currentInputs.keys;
      await this.executeTask("formatKeys", () =>
        Effect.tryPromise({
          try: () => Promise.all(keys.map((key) => getKeyDisplayString(key))),
          catch: (error) => error,
        }).pipe(
          Effect.map((formattedKeys) => {
            if (!signal.aborted && sameKeys(keys, this.currentInputs.keys)) {
              this.setState({ formattedKeys });
            }
          }),
          Effect.catch((error) => {
            if (signal.aborted) return Effect.interrupt;
            const { bgModules, logger } = this.deps;
            if (bgModules === null) {
              logger.error("key-display:format-keys", { error });
            } else {
              bgModules.errorHandling.events.emitDetached({
                type: "captureError",
                error,
                options: {
                  context: "key-display:format-keys",
                  errorClass: "yellow",
                },
              });
            }
            if (!sameKeys(keys, this.currentInputs.keys)) return Effect.void;
            this.setState({ formattedKeys: keys });
            return Effect.fail(error);
          }),
        ),
      );
      if (signal.aborted) return;
    } while (!sameKeys(keys, this.currentInputs.keys));
  }
}
