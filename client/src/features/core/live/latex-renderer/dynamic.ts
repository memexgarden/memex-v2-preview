import { DynamicLatexRendererLogic } from "../../utils/latex-renderer/dynamic-latex-renderer-logic";
import { DynamicLatexService } from "../../utils/latex-renderer/dynamic-latex-service";
import type { LatexRenderer } from "../../utils/latex-renderer/types";

export function createLatexRenderer(): LatexRenderer {
  return new DynamicLatexRendererLogic({
    service: new DynamicLatexService(),
  });
}
