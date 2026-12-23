import { ConsoleLoggerService } from "@app/common/features/core/services/console-logger-service";
import { LatexOffscreenService } from "../../utils/latex-renderer/latex-offscreen-service";
import { LatexRendererLogic } from "../../utils/latex-renderer/latex-renderer-logic";
import type { LatexRenderer } from "../../utils/latex-renderer/types";

export function createLatexRenderer(): LatexRenderer {
  return new LatexRendererLogic({
    logger: new ConsoleLoggerService({ minLevel: "debug" }),
    offscreenService: new LatexOffscreenService(),
  });
}
