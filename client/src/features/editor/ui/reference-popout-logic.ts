import { Logic } from "@app/common/features/core/logic/logic";
import {
  ReferencePopoutPlugin,
  type ReferencePopoutDeps,
} from "./reference-popout-plugin";

export class ReferencePopoutLogic extends Logic<
  ReferencePopoutDeps,
  object,
  never,
  { popout: ReferencePopoutPlugin }
> {
  constructor(deps: ReferencePopoutDeps) {
    super({
      deps,
      initialState: {},
      plugins: { popout: (deps) => new ReferencePopoutPlugin(deps) },
    });
  }
}
