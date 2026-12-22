import { ConsoleLoggerService } from "@app/common/features/core/services/console-logger-service";
import { LatexOffscreenService } from "./latex-offscreen-service";
import { LatexRendererLogic } from "./latex-renderer-logic";
import type { LatexRenderer } from "./types";

export function createLatexRenderer(): LatexRenderer {
  return new LatexRendererLogic({
    logger: new ConsoleLoggerService({ minLevel: "debug" }),
    offscreenService: new LatexOffscreenService(),
  });
}
