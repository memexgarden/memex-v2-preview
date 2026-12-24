import type { Effect, Result } from "effect";
import { submittedWrite } from "@/features/core/logic/submitted-write";
import type { SearchLogicDeps } from "./search-logic-core";

/** A write of the search that shows its failure to the user. */
export function searchWrite<Value>(params: {
  deps: Pick<SearchLogicDeps, "bgModules" | "globalLogic">;
  context: string;
  message: string;
  isShownInline?: () => boolean;
  write: Effect.Effect<Value, unknown>;
}): Effect.Effect<Result.Result<Value, unknown>> {
  return submittedWrite(params);
}
