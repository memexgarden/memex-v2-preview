import type { TaskState } from "@app/common/features/core/logic/logic";

/** How the instance pays for AI search. */
export type AiSearchPayment = "memex-credits" | "openrouter-key";

type AiSearchSetupStep =
  | "loading"
  /** Only pages of the instance itself can use its admin API. */
  | "open-instance"
  | "ask-admin"
  /** The key comes from the environment of the deployment. */
  | "managed"
  | "choose"
  | "key"
  /** The frame of the memex.garden account setting: the sign-in and the credit packs. */
  | "memex-garden"
  | "backfill"
  | "restarting"
  | "ready";

export type AiSearchSetupState = {
  open: boolean;
  step: AiSearchSetupStep;
  /** AI search is set up, but the Memex credits that pay for it are used up. */
  noCreditsLeft: boolean;
  error: string | null;
  /** Validation failure for the entered OpenRouter key on the key step. */
  apiKeyError: string | null;
  payment: AiSearchPayment;
  apiKey: string;
  /** A key is being saved, or a connection is being requested. */
  saving: boolean;
  unindexedItems: number;
  pdfsWithoutKey: number;
  backfill: boolean;
  /** The services still run without the saved OpenRouter key. */
  needsRestart: boolean;
  /** What Memex credits cost for indexing, as memex.garden publishes it. Null until it has loaded. */
  embeddingPrice: string | null;
  /** From the `selfHostingFeatures` price cache; shown with a Retry where the copy needs the price. */
  pricesError: string | null;
  saveKeyState: TaskState;
  saveKeyError: string | null;
  openMemexGardenState: TaskState;
  openMemexGardenError: string | null;
  finishState: TaskState;
  finishError: string | null;
};
