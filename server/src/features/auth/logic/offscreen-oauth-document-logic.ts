import type { OffscreenOAuthRuntimeConfig } from "../types";
import { buildOffscreenOAuthRuntimeSource } from "../utils/offscreen-oauth-runtime";

export class OffscreenOAuthDocumentLogic {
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
