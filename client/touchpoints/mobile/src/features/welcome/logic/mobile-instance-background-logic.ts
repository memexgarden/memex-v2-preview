import { Logic } from "@app/common/features/core/logic/logic";
import type { NativeHostInstance } from "@app/common/features/ui-environment/types";
import type {
  MobileInstanceBackgroundDependencies,
  MobileInstanceBackgroundRemoteInterface,
} from "./types";

export class MobileInstanceBackgroundLogic extends Logic<
  MobileInstanceBackgroundDependencies,
  Record<string, never>
> {
  readonly remoteInterface: MobileInstanceBackgroundRemoteInterface;

  constructor(deps: MobileInstanceBackgroundDependencies) {
    super({ deps, initialState: {} });
    const instance: NativeHostInstance = {
      defaultOrigin: deps.defaultOrigin,
      selectedOrigin: deps.selectedOrigin,
    };
    this.remoteInterface = {
      getInstance: () => instance,
      selectInstance: (origin) => deps.selectInstance(origin),
    };
  }
}
