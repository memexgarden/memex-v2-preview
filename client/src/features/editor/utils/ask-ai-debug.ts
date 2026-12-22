/** The developer switched on the log of the steps of an Ask AI request. */
export const isAskAiDebugEnabled = (): boolean =>
  (
    globalThis as typeof globalThis & {
      __MEMEX_DEBUG_ASK_AI?: boolean;
    }
  ).__MEMEX_DEBUG_ASK_AI === true ||
  globalThis.localStorage?.getItem("__MEMEX_DEBUG_ASK_AI") === "true";
