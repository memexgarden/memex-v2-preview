import type { PdfRendererContext } from "./pdf-renderer-types";

/** Remembers the account of the reader's action. The answer is false after another account signed in. */
export function trackViewerAccount(globalLogic: {
  state: Pick<PdfRendererContext["globalLogic"]["state"], "user">;
}): () => boolean {
  const userId = globalLogic.state.user?.id;
  // The user can still load when the reader acts.
  return () => userId === undefined || globalLogic.state.user?.id === userId;
}
