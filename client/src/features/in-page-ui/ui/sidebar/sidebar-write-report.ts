import { Cause, Effect } from "effect";
import type { SidebarLogicDependencies } from "./logic-state";

export type SidebarWriteReportDeps = {
  bgModules: Pick<SidebarLogicDependencies["bgModules"], "errorHandling">;
  globalLogic: Pick<SidebarLogicDependencies["globalLogic"], "events">;
};

/**
 * Rule W: the write finishes also after the sidebar closes. A failure is
 * captured and shown one time, and stays a failure of the Effect.
 */
export function reportSidebarWriteFailure<A, E>(
  deps: SidebarWriteReportDeps,
  write: Effect.Effect<A, E>,
  { context, message }: { context: string; message: string },
): Effect.Effect<A, E> {
  return Effect.uninterruptible(
    write.pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() => {
          deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error: Cause.squash(cause),
            options: { context, errorClass: "red" },
          });
          deps.globalLogic.events.emitDetached({
            type: "showError",
            errorCategory: "red",
            message,
          });
        }),
      ),
    ),
  );
}

/** One request to save, with its failure report. */
export function reportedSidebarWrite<A>(
  deps: SidebarWriteReportDeps,
  {
    write,
    ...report
  }: { write: () => Promise<A>; context: string; message: string },
): Effect.Effect<A, unknown> {
  return reportSidebarWriteFailure(
    deps,
    Effect.tryPromise({ try: write, catch: (error) => error }),
    report,
  );
}
