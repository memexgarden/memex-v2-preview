import { DynamicLatexRendererLogic } from "./dynamic-latex-renderer-logic";
import { DynamicLatexService } from "./dynamic-latex-service";
import type { LatexRenderer } from "./types";

export function createLatexRenderer(): LatexRenderer {
  return new DynamicLatexRendererLogic({
    service: new DynamicLatexService(),
  });
}
