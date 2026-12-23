import { Logic } from "@app/common/features/core/logic/logic";
import { ImageReferencePillPlugin } from "./image-reference-pill-plugin";

export class ImageReferencePillLogic extends Logic<
  object,
  object,
  never,
  { image: ImageReferencePillPlugin }
> {
  constructor(deps: object) {
    super({
      deps,
      initialState: {},
      plugins: { image: (deps) => new ImageReferencePillPlugin(deps) },
    });
  }
}
