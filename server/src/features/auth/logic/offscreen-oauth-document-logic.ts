import type { OffscreenOAuthRuntimeConfig } from "../types";
import { buildOffscreenOAuthRuntimeSource } from "../utils/offscreen-oauth-runtime";
import { Logic } from "@app/common/features/core/logic/logic";

export class OffscreenOAuthDocumentLogic extends Logic<
  Record<string, never>,
  Record<string, never>
> {
  constructor() {
    super({ deps: {}, initialState: {} });
  }

  buildDocument(config: OffscreenOAuthRuntimeConfig): string {
    const runtimeSource = buildOffscreenOAuthRuntimeSource(config);
    return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Memex Offscreen OAuth</title>
  </head>
  <body>
    <script type="module">${runtimeSource}</script>
  </body>
</html>`;
  }
}
