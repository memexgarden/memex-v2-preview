import type { Effect } from "effect";
import { runTask } from "@app/common/features/core/logic/logic-task";
import type { OptionsContextType } from "@/features/core/live/options-script/types";

/**
 * Runs work that no state shows, and reports its failure. The signal stops it.
 * Resolves to whether the work completed.
 */
export async function runReportedTask({
  name,
  signal,
  deps,
  errorHandling,
  work,
}: {
  name: string;
  signal: AbortSignal;
  deps: unknown;
  errorHandling: Pick<
    OptionsContextType["bgModules"]["errorHandling"],
    "events"
  >;
  work: Effect.Effect<void, unknown>;
}): Promise<boolean> {
  const outcome = await runTask({ name, signal, deps, task: () => work });
  if (outcome.kind === "error" || outcome.kind === "defect") {
    errorHandling.events.emitDetached({
      type: "captureError",
      error: outcome.error,
      options: { context: `web-app:${name}`, errorClass: "yellow" },
    });
  }
  return outcome.kind === "success";
}
